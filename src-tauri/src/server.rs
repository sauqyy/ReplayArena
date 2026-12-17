// The HTTP server: the same API the Python backend had, plus the built web app.
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::Path;
use std::process::Child;
use std::sync::{Arc, Mutex};

use axum::extract::{ConnectInfo, DefaultBodyLimit, Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use duckdb::Connection;
use serde::Deserialize;
use serde_json::json;
use tokio::net::TcpListener;

use tauri::Manager;
use tower_http::compression::CompressionLayer;

use crate::{accounts, lobbies, tunnel, update};

const LOCAL_PORT: u16 = 47800;
const GUEST_PORT: u16 = 47802; // only reached through the online tunnel
/// Daily bars roll at 22:00 UTC, the CME maintenance break in both DST regimes.
const DAY_ORIGIN: i64 = 22 * 3600;

#[derive(rust_embed::RustEmbed)]
#[folder = "../frontend/dist"]
struct Web;

pub struct AppState {
    pub app: tauri::AppHandle,
    db: Mutex<Connection>,
    one_min: String,
    one_sec: String,
    range_1m: (i64, i64),
    pub range_1s: (i64, i64),
    pub accounts: accounts::Store,
    pub lobbies: Mutex<HashMap<String, lobbies::Lobby>>,
    online: Mutex<Option<Online>>,
    opening: tokio::sync::Mutex<()>,
}
pub type Shared = Arc<AppState>;

struct Online {
    url: String,
    key: String, // part of the invite link; without it nobody can join as a guest
    tunnel: Child,
}

/// Marks requests that came in from the internet.
#[derive(Clone, Copy)]
pub struct Public;

impl AppState {
    pub fn invite_key_is(&self, key: &str) -> bool {
        self.online.lock().unwrap().as_ref().is_some_and(|o| o.key == key)
    }

    pub fn close_tunnel(&self) {
        if let Some(mut online) = self.online.lock().unwrap().take() {
            let _ = online.tunnel.kill();
            let _ = online.tunnel.wait();
        }
    }
}

/// An error the web app can show: a status and {"detail": "..."}.
pub struct Fail(pub StatusCode, pub String);
impl Fail {
    pub fn new(status: StatusCode, detail: impl Into<String>) -> Self {
        Fail(status, detail.into())
    }
}
impl<E: std::error::Error> From<E> for Fail {
    fn from(e: E) -> Self {
        Fail(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
    }
}
impl IntoResponse for Fail {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "detail": self.1 }))).into_response()
    }
}

fn range(db: &Connection, glob: &str) -> Result<(i64, i64), String> {
    let sql = format!("select epoch(min(ts_event)::timestamptz)::bigint, epoch(max(ts_event)::timestamptz)::bigint from read_parquet('{glob}')");
    db.query_row(&sql, [], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|e| format!("Could not read the price data: {e}"))
}

pub async fn start(app: tauri::AppHandle, data: &Path, home: &Path) -> Result<(String, Shared), String> {
    let dir = data.to_string_lossy().replace('\\', "/").replace('\'', "''");
    let db = Connection::open_in_memory().map_err(|e| e.to_string())?;
    let one_min = format!("{dir}/nq_1m_*.parquet");
    let one_sec = format!("{dir}/nq_1s_*.parquet");
    let range_1m = range(&db, &one_min)?;
    let range_1s = range(&db, &one_sec)?;
    let state: Shared = Arc::new(AppState {
        app,
        db: Mutex::new(db),
        one_min,
        one_sec,
        range_1m,
        range_1s,
        accounts: accounts::Store::open(home)?,
        lobbies: Mutex::new(HashMap::new()),
        online: Mutex::new(None),
        opening: tokio::sync::Mutex::new(()),
    });
    // both only listen on this computer; the second one is what the online tunnel leads to
    let bind = |port: u16| async move { TcpListener::bind(("127.0.0.1", port)).await.map_err(|e| format!("Port {port} is in use: {e}")) };
    let own = bind(LOCAL_PORT).await?;
    let guests = bind(GUEST_PORT).await?;
    serve(own, router(state.clone()));
    // friends get the price data compressed (about a sixth of the size); this computer has no use for that
    serve(guests, router(state.clone()).layer(Extension(Public)).layer(CompressionLayer::new()));
    Ok((format!("http://127.0.0.1:{LOCAL_PORT}/"), state))
}

fn serve(listener: TcpListener, app: Router) {
    let app = app.into_make_service_with_connect_info::<SocketAddr>();
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
}

fn router(state: Shared) -> Router {
    Router::new()
        .route("/api/config", get(config))
        .route("/api/online", post(online).delete(offline))
        .route("/api/visit", post(visit))
        .route("/api/phone", post(phone_start).delete(phone_stop))
        .route("/api/update", get(update::check).post(update::install))
        .route("/api/update/progress", get(update::progress))
        .route("/api/meta", get(meta))
        .route("/api/bars", get(bars))
        .route("/api/base", get(base))
        .merge(accounts::routes())
        .merge(lobbies::routes())
        .layer(middleware::from_fn_with_state(state.clone(), require_login))
        .layer(DefaultBodyLimit::max(30_000_000))
        .fallback(static_files)
        .with_state(state)
}

/// The price data, saved progress and lobbies are for signed-in users only. From the internet there
/// are no accounts at all: only guests with an invite, and only for the lobby they were invited to.
async fn require_login(State(state): State<Shared>, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    if !path.starts_with("/api/") {
        return next.run(request).await;
    }
    if request.extensions().get::<Public>().is_some() {
        let open = ["/api/config", "/api/guest", "/api/me", "/api/logout", "/api/phone-login"].contains(&path);
        if !open && state.accounts.phone_of(request.headers()).is_some() {
            // the owner's phone: the backtester and its saves, nothing that manages the computer
            let reads = request.method() == axum::http::Method::GET && ["/api/profile", "/api/profile/picture"].contains(&path);
            if !reads && !["/api/meta", "/api/bars", "/api/base", "/api/progress"].contains(&path) {
                return Fail::new(StatusCode::FORBIDDEN, "Do this on your computer").into_response();
            }
        } else if !open {
            let Some(guest) = state.accounts.guest_of(request.headers()) else {
                return Fail::new(StatusCode::UNAUTHORIZED, "not signed in").into_response();
            };
            let lobby = format!("/api/lobby/{}", guest.code);
            let allowed = ["/api/meta", "/api/bars", "/api/base", "/api/progress"].contains(&path)
                || path.strip_prefix(&lobby).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'));
            if !allowed {
                return Fail::new(StatusCode::FORBIDDEN, "Guests can only play in the lobby they were invited to").into_response();
            }
        }
    } else if !["/api/config", "/api/guest", "/api/login", "/api/cloud-login", "/api/register", "/api/logout", "/api/me"].contains(&path)
        && state.accounts.user_of(request.headers()).is_none()
    {
        return Fail::new(StatusCode::UNAUTHORIZED, "not signed in").into_response();
    }
    next.run(request).await
}

/// True for this program's own window.
pub fn is_local(public: &Option<Extension<Public>>, peer: SocketAddr, headers: &HeaderMap) -> bool {
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    public.is_none() && peer.ip().is_loopback() && (host.starts_with("127.0.0.1:") || host.starts_with("localhost:"))
}

async fn config(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Response {
    let app = is_local(&public, peer, &headers);
    let online = state.online.lock().unwrap().as_mut().and_then(|o| (app && matches!(o.tunnel.try_wait(), Ok(None))).then(|| json!({ "url": o.url, "key": o.key })));
    let phone = public.is_some() && state.accounts.phone_of(&headers).is_some();
    Json(json!({ "invite": false, "app": app, "guest": public.is_some() && !phone, "online": online })).into_response()
}

/// Gets a public address, so friends anywhere can join a lobby.
async fn online(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    if !is_local(&public, peer, &headers) {
        return Err(Fail::new(StatusCode::FORBIDDEN, "Only the computer running the app can do this"));
    }
    let (url, key) = ensure_online(&state).await?;
    Ok(Json(json!({ "url": url, "key": key })).into_response())
}

/// The pages are drawn a size too big for a desktop screen, so the app shows them smaller.
pub const UI_ZOOM: f64 = 0.85;

/// Is this another player's invite link? Only the link services the app itself uses are opened.
fn invite_link(text: &str) -> Option<tauri::Url> {
    let url = tauri::Url::parse(text.trim()).ok()?;
    let host = url.host_str()?;
    let known = [".trycloudflare.com", ".pinggy-free.link", ".lhr.life"].iter().any(|end| host.ends_with(end));
    let has = |name: &str| url.query_pairs().any(|(k, v)| k == name && !v.is_empty());
    (url.scheme() == "https" && known && has("lobby") && has("key")).then_some(url)
}

#[derive(Deserialize)]
struct Visit {
    url: String,
}

/// Joins a friend's game: their computer serves the page, so it gets a window of its own. A frame
/// inside our window would not be allowed to keep the sign-in. That window can't control the app.
async fn visit(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Json(body): Json<Visit>) -> Result<Response, Fail> {
    if !is_local(&public, peer, &headers) {
        return Err(Fail::new(StatusCode::FORBIDDEN, "Only the computer running the app can do this"));
    }
    let url = invite_link(&body.url).ok_or_else(|| Fail::new(StatusCode::BAD_REQUEST, "That is not a ReplayArena invite link. Paste the whole link your friend sent."))?;
    let failed = |e: tauri::Error| Fail::new(StatusCode::INTERNAL_SERVER_ERROR, format!("Could not open the window: {e}"));
    if let Some(window) = state.app.get_webview_window("friend") {
        window.navigate(url).map_err(failed)?;
        let _ = window.unminimize();
        window.set_focus().map_err(failed)?;
    } else {
        tauri::WebviewWindowBuilder::new(&state.app, "friend", tauri::WebviewUrl::External(url))
            .title("ReplayArena: friend's game")
            .inner_size(1280.0, 820.0)
            .center()
            .build()
            .map_err(failed)?
            .set_zoom(UI_ZOOM)
            .map_err(failed)?;
    }
    Ok(Json(json!({})).into_response())
}

/// Closes the public address, so that the next lobby gets a new link.
async fn offline(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    if !is_local(&public, peer, &headers) {
        return Err(Fail::new(StatusCode::FORBIDDEN, "Only the computer running the app can do this"));
    }
    let _one_at_a_time = state.opening.lock().await;
    state.close_tunnel();
    Ok(Json(json!({})).into_response())
}

/// A private link for the owner's own phone: it opens the backtester signed in as them.
async fn phone_start(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    if !is_local(&public, peer, &headers) {
        return Err(Fail::new(StatusCode::FORBIDDEN, "Only the computer running the app can do this"));
    }
    let name = state.accounts.user_of(&headers).ok_or_else(|| Fail::new(StatusCode::UNAUTHORIZED, "not signed in"))?;
    let (url, _) = ensure_online(&state).await?;
    let key = state.accounts.start_phone(&name);
    Ok(Json(json!({ "link": format!("{url}/?phone={key}") })).into_response())
}

async fn phone_stop(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    if !is_local(&public, peer, &headers) {
        return Err(Fail::new(StatusCode::FORBIDDEN, "Only the computer running the app can do this"));
    }
    state.accounts.stop_phone();
    Ok(Json(json!({})).into_response())
}

/// The public address and invite key, opening the tunnel if it is not running.
async fn ensure_online(state: &Shared) -> Result<(String, String), Fail> {
    let _one_at_a_time = state.opening.lock().await;
    if let Some(o) = state.online.lock().unwrap().as_mut() {
        if matches!(o.tunnel.try_wait(), Ok(None)) {
            return Ok((o.url.clone(), o.key.clone()));
        }
    }
    let (child, url) = tauri::async_runtime::spawn_blocking(|| tunnel::open(GUEST_PORT))
        .await?
        .map_err(|e| Fail::new(StatusCode::BAD_GATEWAY, e))?;
    let key: String = rand::random::<[u8; 12]>().iter().map(|b| format!("{b:02x}")).collect();
    let reply = (url.clone(), key.clone());
    *state.online.lock().unwrap() = Some(Online { url, key, tunnel: child });
    Ok(reply)
}

async fn meta(State(s): State<Shared>) -> Response {
    Json(json!({ "min_1m": s.range_1m.0, "max_1m": s.range_1m.1, "min_1s": s.range_1s.0, "max_1s": s.range_1s.1 })).into_response()
}

/// Runs a query returning (time, open, high, low, close, volume) rows and packs them into columns.
async fn candles(state: Shared, sql: String) -> Result<Response, Fail> {
    let db = state.db.lock().unwrap().try_clone()?;
    tauri::async_runtime::spawn_blocking(move || -> Result<Response, Fail> {
        let (mut t, mut o, mut h, mut l, mut c, mut v) = (vec![], vec![], vec![], vec![], vec![], vec![]);
        let mut statement = db.prepare(&sql)?;
        let mut rows = statement.query([])?;
        while let Some(r) = rows.next()? {
            t.push(r.get::<_, i64>(0)?);
            o.push(r.get::<_, f64>(1)?);
            h.push(r.get::<_, f64>(2)?);
            l.push(r.get::<_, f64>(3)?);
            c.push(r.get::<_, f64>(4)?);
            v.push(r.get::<_, i64>(5)?);
        }
        Ok(Json(json!({ "t": t, "o": o, "h": h, "l": l, "c": c, "v": v })).into_response())
    })
    .await?
}

#[derive(Deserialize)]
struct Bars {
    tf: i64,
    end: i64,
    limit: Option<i64>,
}

/// Aggregated bars with bucket start < end (epoch seconds), oldest first.
async fn bars(State(s): State<Shared>, Query(q): Query<Bars>) -> Result<Response, Fail> {
    let limit = q.limit.unwrap_or(500);
    if !(1..=86400).contains(&q.tf) || !(1..=5000).contains(&limit) || !(0..=4_000_000_000).contains(&q.end) {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "bad tf/limit"));
    }
    let (glob, lower) = if q.tf < 60 {
        if q.end <= s.range_1s.0 {
            return Err(Fail::new(StatusCode::BAD_REQUEST, "sub-minute data only exists from the 1s range"));
        }
        (&s.one_sec, s.range_1s.0)
    } else {
        (&s.one_min, s.range_1m.0)
    };
    let (tf, end) = (q.tf, q.end);
    let origin = if tf == 86400 { DAY_ORIGIN } else { 0 };
    let start = lower.max((end as f64 - tf as f64 * limit as f64 * 1.6 - 4.0 * 86400.0) as i64);
    let sql = format!(
        "select bucket, o, h, l, c, v from (
           select (floor((epoch(ts_event::timestamptz) - {origin}) / {tf}) * {tf} + {origin})::bigint as bucket,
                  arg_min(open, ts_event) o, max(high) h, min(low) l,
                  arg_max(close, ts_event) c, sum(volume)::bigint v
           from read_parquet('{glob}')
           where ts_event >= to_timestamp({start})::timestamptz_ns and ts_event < to_timestamp({end})::timestamptz_ns
           group by 1 order by 1 desc limit {limit}
         ) order by bucket"
    );
    candles(s.clone(), sql).await
}

#[derive(Deserialize)]
struct Base {
    start: i64,
    end: i64,
    res: String,
}

/// Raw base bars in [start, end) for replay. res is '1s' or '1m'.
async fn base(State(s): State<Shared>, Query(q): Query<Base>) -> Result<Response, Fail> {
    let bounds = 0..=4_000_000_000i64;
    if !["1s", "1m"].contains(&q.res.as_str()) || !bounds.contains(&q.start) || !bounds.contains(&q.end) || q.end - q.start > 5 * 86400 {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "bad res or window too large"));
    }
    let glob = if q.res == "1s" { &s.one_sec } else { &s.one_min };
    let (start, end) = (q.start, q.end);
    let sql = format!(
        "select epoch(ts_event::timestamptz)::bigint, open, high, low, close, volume::bigint from read_parquet('{glob}')
         where ts_event >= to_timestamp({start})::timestamptz_ns and ts_event < to_timestamp({end})::timestamptz_ns
         order by ts_event"
    );
    candles(s.clone(), sql).await
}

async fn static_files(uri: Uri) -> Response {
    let path = match uri.path().trim_start_matches('/') {
        "" => "index.html",
        p => p,
    };
    match Web::get(path) {
        Some(file) => ([(header::CONTENT_TYPE, mime_guess::from_path(path).first_or_octet_stream().to_string())], file.data).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_invite_links_are_opened() {
        assert!(super::invite_link("https://a-b.run.pinggy-free.link/?lobby=ABC123&key=ff").is_some());
        assert!(super::invite_link("https://x.trycloudflare.com/?lobby=ABC123&key=ff").is_some());
        for bad in ["http://x.trycloudflare.com/?lobby=A&key=b", "https://example.com/?lobby=A&key=b", "https://x.trycloudflare.com/", "ABC123"] {
            assert!(super::invite_link(bad).is_none(), "{bad}");
        }
    }
}
