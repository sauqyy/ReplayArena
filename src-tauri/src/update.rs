// The "Check for updates" button: looks at the latest GitHub release and installs it. Only files
// signed with the release key are accepted (the public half is in tauri.conf.json).
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::time::Duration;

use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde_json::json;
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::server::{is_local, Fail, Public, Shared};

async fn latest(state: &Shared) -> Result<Option<Update>, Fail> {
    let closing = state.clone();
    let updater = state.app.updater_builder().on_before_exit(move || closing.close_tunnel()).build();
    let found = match updater {
        Ok(updater) => updater.check().await,
        Err(e) => Err(e),
    };
    found.map_err(|e| Fail::new(StatusCode::BAD_GATEWAY, format!("Could not check for updates: {e}")))
}

fn only_here(public: &Option<Extension<Public>>, peer: SocketAddr, headers: &HeaderMap) -> Result<(), Fail> {
    if is_local(public, peer, headers) {
        Ok(())
    } else {
        Err(Fail::new(StatusCode::FORBIDDEN, "Only the computer running the app can do this"))
    }
}

pub async fn check(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    only_here(&public, peer, &headers)?;
    let newer = latest(&state).await?.map(|u| u.version);
    Ok(Json(json!({ "current": state.app.package_info().version.to_string(), "latest": newer })).into_response())
}

static BUSY: AtomicBool = AtomicBool::new(false);
static DONE: AtomicU64 = AtomicU64::new(0); // bytes downloaded so far
static TOTAL: AtomicU64 = AtomicU64::new(0); // 0 while the size is unknown
static READY: AtomicBool = AtomicBool::new(false); // downloaded and checked: the app is about to close

/// How far the download has got, for the bar in the app.
pub async fn progress(public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    only_here(&public, peer, &headers)?;
    Ok(Json(json!({ "done": DONE.load(Relaxed), "total": TOTAL.load(Relaxed), "installing": READY.load(Relaxed) })).into_response())
}

/// Downloads and runs the new installer, without a window of its own. The app closes, and the installer reopens it.
pub async fn install(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    only_here(&public, peer, &headers)?;
    if BUSY.swap(true, Relaxed) {
        return Err(Fail::new(StatusCode::CONFLICT, "The update is already downloading"));
    }
    DONE.store(0, Relaxed);
    TOTAL.store(0, Relaxed);
    READY.store(false, Relaxed);
    let result = download_and_install(&state).await;
    BUSY.store(false, Relaxed);
    result.map(|()| Json(json!({})).into_response())
}

async fn download_and_install(state: &Shared) -> Result<(), Fail> {
    let Some(update) = latest(state).await? else {
        return Err(Fail::new(StatusCode::CONFLICT, "You already have the latest version"));
    };
    let failed = |e| Fail::new(StatusCode::BAD_GATEWAY, format!("Could not install the update: {e}"));
    let bytes = update
        .download(
            |chunk, total| {
                TOTAL.store(total.unwrap_or(0), Relaxed);
                DONE.fetch_add(chunk as u64, Relaxed);
            },
            || {},
        )
        .await
        .map_err(failed)?;
    READY.store(true, Relaxed);
    tokio::time::sleep(Duration::from_millis(1200)).await; // long enough to read that the app will reopen
    update.install(bytes).map_err(failed)
}
