// Accounts and saves. An account is a Supabase account, linked here to a user of this computer. Users and
// sign-ins are in accounts.db (SQLite); each user's progress is in its own save file, saves/<name>.json. Passwords are salted scrypt hashes, sign-ins hashed tokens in an HttpOnly cookie.
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::extract::{ConnectInfo, State};
use axum::Extension;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::server::{is_local, Fail, Public, Shared};

const COOKIE: &str = "nq_session";
// the same project and publishable key as frontend/src/cloud.js
const CLOUD_URL: &str = match option_env!("VITE_SUPABASE_URL") {
    Some(url) => url,
    None => "https://rvvvfohytsbyxspqbkaq.supabase.co",
};
const CLOUD_KEY: &str = match option_env!("VITE_SUPABASE_KEY") {
    Some(key) => key,
    None => "sb_publishable_9Cuxt7mnY4SRfoHp36xazA_3Bb859Fv",
};
const DAYS: i64 = 30;
const MAX_VALUE: usize = 4_000_000; // characters in one saved item
const MAX_TOTAL: usize = 25_000_000; // characters saved by one account

pub struct Store {
    db: Mutex<Connection>,
    saves: PathBuf,
    write: Mutex<()>,
    fails: Mutex<HashMap<IpAddr, Vec<Instant>>>,
    guests: Mutex<HashMap<String, Guest>>, // by token hash; forgotten when the app closes
    // the owner playing from their phone: the secret in the link, and the sign-ins made with it
    phone_key: Mutex<Option<(String, String)>>,  // (secret, user name)
    phones: Mutex<HashMap<String, String>>,      // token hash -> user name
}

/// A friend who joined with a nickname and an invite link.
#[derive(Clone)]
pub struct Guest {
    pub name: String,
    pub code: String, // the one lobby they were invited to
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hash(password: &str, salt: &[u8]) -> Vec<u8> {
    let mut out = vec![0; 64];
    let params = scrypt::Params::new(14, 8, 1, 64).expect("scrypt settings");
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut out).expect("scrypt output length");
    out
}

/// Compares without stopping at the first difference.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn token_of(headers: &HeaderMap) -> Option<String> {
    let cookies = headers.get(header::COOKIE)?.to_str().ok()?;
    cookies.split(';').find_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('=').map(str::to_owned))
}

impl Store {
    pub fn open(home: &Path) -> Result<Store, String> {
        let saves = home.join("saves");
        std::fs::create_dir_all(&saves).map_err(|e| e.to_string())?;
        let db = Connection::open(home.join("accounts.db")).map_err(|e| e.to_string())?;
        db.execute_batch(
            "create table if not exists users (id integer primary key, name text unique collate nocase, salt blob, hash blob);
             create table if not exists tokens (hash text primary key, user_id integer, expires integer);
             create table if not exists cloud (uid text primary key, name text collate nocase);
             create table if not exists profiles (name text primary key collate nocase, display text, picture blob, mime text, rev integer not null default 0);",
        )
        .map_err(|e| e.to_string())?;
        Ok(Store { db: Mutex::new(db), saves, write: Mutex::new(()), fails: Mutex::new(HashMap::new()), guests: Mutex::new(HashMap::new()), phone_key: Mutex::new(None), phones: Mutex::new(HashMap::new()) })
    }

    pub fn guest_of(&self, headers: &HeaderMap) -> Option<Guest> {
        let token = token_of(headers)?;
        self.guests.lock().unwrap().get(&hex(&Sha256::digest(token.as_bytes()))).cloned()
    }

    /// Signs a guest in and returns the cookie to send back.
    pub fn add_guest(&self, name: &str, code: &str) -> String {
        let token = hex(&rand::random::<[u8; 32]>());
        self.guests.lock().unwrap().insert(hex(&Sha256::digest(token.as_bytes())), Guest { name: name.into(), code: code.into() });
        format!("{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict")
    }

    /// The user whose phone this is, if it signed in with the phone link.
    pub fn phone_of(&self, headers: &HeaderMap) -> Option<String> {
        let token = token_of(headers)?;
        self.phones.lock().unwrap().get(&hex(&Sha256::digest(token.as_bytes()))).cloned()
    }

    /// Makes a new secret for `name`'s phone link. Phones that used an earlier one are signed out.
    pub fn start_phone(&self, name: &str) -> String {
        let key = hex(&rand::random::<[u8; 32]>());
        self.stop_phone();
        *self.phone_key.lock().unwrap() = Some((key.clone(), name.into()));
        key
    }

    pub fn stop_phone(&self) {
        *self.phone_key.lock().unwrap() = None;
        self.phones.lock().unwrap().clear();
    }

    /// The name of the signed-in user or guest, or None.
    pub fn user_of(&self, headers: &HeaderMap) -> Option<String> {
        if let Some(guest) = self.guest_of(headers) {
            return Some(guest.name);
        }
        if let Some(name) = self.phone_of(headers) {
            return Some(name);
        }
        let token = token_of(headers)?;
        self.db
            .lock()
            .unwrap()
            .query_row(
                "select u.name from tokens t join users u on u.id = t.user_id where t.hash = ?1 and t.expires > ?2",
                (hex(&Sha256::digest(token.as_bytes())), now()),
                |r| r.get(0),
            )
            .ok()
    }

    fn is_cloud(&self, name: &str) -> bool {
        self.db.lock().unwrap().query_row("select 1 from cloud where name = ?1", [name], |_| Ok(())).is_ok()
    }

    /// The user of this computer that belongs to a Supabase account. The first time, that is `current` (an older
    /// account moving online) if it has none yet, and otherwise a new user named after `wanted`.
    fn linked(&self, uid: &str, current: Option<String>, wanted: &str, display: &str) -> Result<(i64, String), Fail> {
        let db = self.db.lock().unwrap();
        let id_of = |name: &str| db.query_row("select id, name from users where name = ?1", [name], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).optional();
        let known: Option<String> = db.query_row("select name from cloud where uid = ?1", [uid], |r| r.get(0)).optional()?;
        if let Some(found) = known.as_deref().map(id_of).transpose()?.flatten() {
            return Ok(found);
        }
        let taken = |name: &str| db.query_row("select 1 from cloud where name = ?1", [name], |_| Ok(())).is_ok();
        let user = match current.filter(|name| !taken(name)).as_deref().map(id_of).transpose()?.flatten() {
            Some(user) => user,
            None => {
                let base = local_name(wanted);
                let mut name = base.clone();
                for n in 2.. {
                    if id_of(&name)?.is_none() && !self.save_file(&name).exists() {
                        break;
                    }
                    name = format!("{base}{n}");
                }
                // no password of its own: Supabase checks it
                db.execute("insert into users (name, salt, hash) values (?1, ?2, ?3)", (&name, &rand::random::<[u8; 16]>()[..], &rand::random::<[u8; 32]>()[..]))?;
                let id = db.last_insert_rowid();
                (id, name)
            }
        };
        db.execute("insert or replace into cloud values (?1, ?2)", (uid, &user.1))?;
        // an older account keeps a name it already chose
        db.execute("insert into profiles (name, display) values (?1, ?2) on conflict(name) do update set display = coalesce(display, ?2)", (&user.1, display))?;
        Ok(user)
    }

    /// The name to show for an account, and the picture's version if it has one.
    pub fn profile(&self, name: &str) -> (Option<String>, Option<i64>) {
        self.db
            .lock()
            .unwrap()
            .query_row("select display, case when picture is null then null else rev end from profiles where name = ?1", [name], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap_or((None, None))
    }

    pub fn picture(&self, name: &str) -> Result<Response, Fail> {
        let found: Option<(Vec<u8>, String)> = self
            .db
            .lock()
            .unwrap()
            .query_row("select picture, mime from profiles where name = ?1 and picture is not null", [name], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let (bytes, mime) = found.ok_or_else(|| Fail::new(StatusCode::NOT_FOUND, "no picture"))?;
        Ok(([(header::CONTENT_TYPE, mime), (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into())], bytes).into_response())
    }

    // names are limited to letters, numbers, dot, dash and underscore; the prefix avoids reserved file names
    fn save_file(&self, name: &str) -> PathBuf {
        self.saves.join(format!("user_{}.json", name.to_lowercase()))
    }

    fn read_save(&self, name: &str) -> Result<HashMap<String, String>, Fail> {
        match std::fs::read_to_string(self.save_file(name)) {
            Ok(text) => Ok(serde_json::from_str(&text)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
            Err(e) => Err(e.into()),
        }
    }

    // ten wrong tries from one address lock it for five minutes
    fn check_rate(&self, ip: IpAddr) -> Result<(), Fail> {
        let mut fails = self.fails.lock().unwrap();
        let recent = fails.entry(ip).or_default();
        recent.retain(|t| t.elapsed().as_secs() < 300);
        if recent.len() >= 10 {
            return Err(Fail::new(StatusCode::TOO_MANY_REQUESTS, "Too many tries. Wait a few minutes"));
        }
        Ok(())
    }

    fn sign_in(&self, user_id: i64, name: &str) -> Result<Response, Fail> {
        let token = hex(&rand::random::<[u8; 32]>());
        let db = self.db.lock().unwrap();
        db.execute("delete from tokens where expires < ?1", [now()])?;
        db.execute("insert into tokens values (?1, ?2, ?3)", (hex(&Sha256::digest(token.as_bytes())), user_id, now() + DAYS * 86400))?;
        let cookie = format!("{COOKIE}={token}; Path=/; Max-Age={}; HttpOnly; SameSite=Strict", DAYS * 86400);
        Ok(([(header::SET_COOKIE, cookie)], Json(json!({ "name": name }))).into_response())
    }
}

#[derive(Deserialize)]
struct Login {
    name: String,
    password: String,
}

async fn me(State(s): State<Shared>, headers: HeaderMap) -> Result<Response, Fail> {
    let name = s.accounts.user_of(&headers).ok_or_else(|| Fail::new(StatusCode::UNAUTHORIZED, "not signed in"))?;
    let guest = s.accounts.guest_of(&headers).map(|g| g.code);
    let phone = s.accounts.phone_of(&headers).is_some();
    let cloud = guest.is_none() && !phone && s.accounts.is_cloud(&name);
    Ok(Json(json!({ "name": name, "guest": guest, "cloud": cloud, "phone": phone })).into_response())
}

/// A user name of this computer made from anything: letters, numbers, dot, dash and underscore.
fn local_name(wanted: &str) -> String {
    let name: String = wanted.chars().filter(|c| c.is_ascii_alphanumeric() || "_.-".contains(*c)).take(24).collect();
    if name.len() < 3 { "player".into() } else { name }
}

#[derive(Deserialize)]
struct CloudLogin {
    access_token: String,
}

#[derive(Deserialize)]
struct CloudUser {
    id: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    user_metadata: serde_json::Value,
}

/// Signs in with a Supabase sign-in. Supabase is asked who the token belongs to, so it cannot be made up.
async fn cloud_login(State(s): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Json(body): Json<CloudLogin>) -> Result<Response, Fail> {
    if !is_local(&public, peer, &headers) {
        return Err(Fail::new(StatusCode::FORBIDDEN, "Only the computer running the app can do this"));
    }
    let offline = |_| Fail::new(StatusCode::BAD_GATEWAY, "Could not reach the cloud. Check your connection");
    let reply = reqwest::Client::new()
        .get(format!("{CLOUD_URL}/auth/v1/user"))
        .header("apikey", CLOUD_KEY)
        .bearer_auth(&body.access_token)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(offline)?;
    if !reply.status().is_success() {
        return Err(Fail::new(StatusCode::UNAUTHORIZED, "That sign-in was not accepted. Try again"));
    }
    let who: CloudUser = reply.json().await.map_err(offline)?;
    let display: String = who.user_metadata["name"].as_str().unwrap_or("").trim().chars().filter(|c| !c.is_control()).take(24).collect();
    let display = if display.is_empty() { who.email.split('@').next().unwrap_or("").chars().take(24).collect() } else { display };
    let current = if s.accounts.guest_of(&headers).is_none() { s.accounts.user_of(&headers) } else { None };
    let (id, name) = s.accounts.linked(&who.id, current, &display, &display)?;
    s.accounts.sign_in(id, &name)
}

async fn register(State(s): State<Shared>, ConnectInfo(peer): ConnectInfo<SocketAddr>, Json(body): Json<Login>) -> Result<Response, Fail> {
    s.accounts.check_rate(peer.ip())?;
    let name = body.name.trim();
    if !(3..=32).contains(&name.len()) || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b)) {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "Name: 3 to 32 letters, numbers, dot, dash or underscore"));
    }
    if !(8..=200).contains(&body.password.chars().count()) {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "Password: at least 8 characters"));
    }
    let salt = rand::random::<[u8; 16]>();
    let hashed = hash(&body.password, &salt);
    let user_id = {
        let db = s.accounts.db.lock().unwrap();
        db.execute("insert into users (name, salt, hash) values (?1, ?2, ?3)", (name, &salt[..], &hashed))
            .map_err(|_| Fail::new(StatusCode::CONFLICT, "That name is taken"))?;
        db.last_insert_rowid()
    };
    s.accounts.sign_in(user_id, name)
}

async fn login(State(s): State<Shared>, ConnectInfo(peer): ConnectInfo<SocketAddr>, Json(body): Json<Login>) -> Result<Response, Fail> {
    s.accounts.check_rate(peer.ip())?;
    let row: Option<(i64, String, Vec<u8>, Vec<u8>)> = s
        .accounts
        .db
        .lock()
        .unwrap()
        .query_row("select id, name, salt, hash from users where name = ?1", [body.name.trim()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .optional()?;
    // hash even for an unknown name, so the answer takes as long either way
    let password: String = body.password.chars().take(200).collect();
    let given = hash(&password, row.as_ref().map(|r| &r.2[..]).unwrap_or(&[0; 16]));
    match row {
        Some((id, name, _, stored)) if same(&given, &stored) => s.accounts.sign_in(id, &name),
        _ => {
            s.accounts.fails.lock().unwrap().entry(peer.ip()).or_default().push(Instant::now());
            Err(Fail::new(StatusCode::UNAUTHORIZED, "Wrong name or password"))
        }
    }
}

async fn logout(State(s): State<Shared>, headers: HeaderMap) -> Result<Response, Fail> {
    if let Some(token) = token_of(&headers) {
        let hashed = hex(&Sha256::digest(token.as_bytes()));
        s.accounts.guests.lock().unwrap().remove(&hashed);
        s.accounts.phones.lock().unwrap().remove(&hashed);
        s.accounts.db.lock().unwrap().execute("delete from tokens where hash = ?1", [hashed])?;
    }
    let cookie = format!("{COOKIE}=; Path=/; Max-Age=0");
    Ok(([(header::SET_COOKIE, cookie)], Json(json!({}))).into_response())
}

#[derive(Deserialize)]
struct PhoneLogin {
    key: String,
}

/// Signs a phone in as the owner of the computer, if it has the secret from the current phone link.
async fn phone_login(State(s): State<Shared>, Json(body): Json<PhoneLogin>) -> Result<Response, Fail> {
    let name = match s.accounts.phone_key.lock().unwrap().as_ref() {
        Some((key, name)) if same(key.as_bytes(), body.key.as_bytes()) => name.clone(),
        _ => return Err(Fail::new(StatusCode::UNAUTHORIZED, "That phone link no longer works")),
    };
    let token = hex(&rand::random::<[u8; 32]>());
    s.accounts.phones.lock().unwrap().insert(hex(&Sha256::digest(token.as_bytes())), name.clone());
    let cookie = format!("{COOKIE}={token}; Path=/; Max-Age=86400; HttpOnly; SameSite=Strict");
    Ok(([(header::SET_COOKIE, cookie)], Json(json!({ "name": name }))).into_response())
}

#[derive(Deserialize)]
struct Progress {
    // who the browser thinks it is saving for, so a save can never land in someone else's account
    name: String,
    // storage key -> saved text, or null when the item was deleted
    items: HashMap<String, Option<String>>,
}

async fn read_progress(State(s): State<Shared>, headers: HeaderMap) -> Result<Response, Fail> {
    let name = s.accounts.user_of(&headers).ok_or_else(|| Fail::new(StatusCode::UNAUTHORIZED, "not signed in"))?;
    if s.accounts.guest_of(&headers).is_some() {
        return Ok(Json(json!({ "items": {} })).into_response()); // guests keep nothing here
    }
    let _guard = s.accounts.write.lock().unwrap();
    Ok(Json(json!({ "items": s.accounts.read_save(&name)? })).into_response())
}

async fn write_progress(State(s): State<Shared>, headers: HeaderMap, Json(body): Json<Progress>) -> Result<Response, Fail> {
    let name = s.accounts.user_of(&headers).ok_or_else(|| Fail::new(StatusCode::UNAUTHORIZED, "not signed in"))?;
    if !body.name.eq_ignore_ascii_case(&name) {
        return Err(Fail::new(StatusCode::CONFLICT, "signed in as someone else"));
    }
    if s.accounts.guest_of(&headers).is_some() {
        return Ok(Json(json!({})).into_response());
    }
    let _guard = s.accounts.write.lock().unwrap();
    let mut save = s.accounts.read_save(&name)?;
    for (key, value) in body.items {
        if !key.starts_with("nq-replay") || key.len() > 120 {
            return Err(Fail::new(StatusCode::BAD_REQUEST, "bad key"));
        }
        match value {
            None => save.remove(&key),
            Some(v) if v.len() > MAX_VALUE => return Err(Fail::new(StatusCode::PAYLOAD_TOO_LARGE, "too much to save")),
            Some(v) => save.insert(key, v),
        };
    }
    if save.values().map(String::len).sum::<usize>() > MAX_TOTAL {
        return Err(Fail::new(StatusCode::PAYLOAD_TOO_LARGE, "account is full"));
    }
    // write beside the old file, then swap, so a crash cannot leave half a save
    let file = s.accounts.save_file(&name);
    let temp = file.with_extension("tmp");
    std::fs::write(&temp, serde_json::to_string(&save)?)?;
    std::fs::rename(&temp, &file)?;
    Ok(Json(json!({})).into_response())
}

/// The signed-in account (guests have no profile).
fn member(s: &Shared, headers: &HeaderMap) -> Result<String, Fail> {
    if s.accounts.guest_of(headers).is_some() {
        return Err(Fail::new(StatusCode::FORBIDDEN, "Guests have no profile"));
    }
    s.accounts.user_of(headers).ok_or_else(|| Fail::new(StatusCode::UNAUTHORIZED, "not signed in"))
}

fn profile_of(s: &Shared, name: &str) -> Response {
    let (display, rev) = s.accounts.profile(name);
    let picture = rev.map(|v| format!("/api/profile/picture?v={v}"));
    Json(json!({ "display": display, "picture": picture })).into_response()
}

async fn read_profile(State(s): State<Shared>, headers: HeaderMap) -> Result<Response, Fail> {
    Ok(profile_of(&s, &member(&s, &headers)?))
}

async fn read_picture(State(s): State<Shared>, headers: HeaderMap) -> Result<Response, Fail> {
    s.accounts.picture(&member(&s, &headers)?)
}

#[derive(Deserialize)]
struct Profile {
    display: String,
    picture: Option<String>, // a data: URL, "" to remove, absent or null to keep
}

/// Only small PNG, JPEG or WebP pictures, checked by their first bytes.
fn decode_picture(url: &str) -> Option<(Vec<u8>, &'static str)> {
    let (kind, data) = url.strip_prefix("data:image/")?.split_once(";base64,")?;
    let bytes = BASE64.decode(data).ok().filter(|b| b.len() <= 200_000)?;
    match kind {
        "png" if bytes.starts_with(b"\x89PNG") => Some((bytes, "image/png")),
        "jpeg" if bytes.starts_with(&[0xff, 0xd8, 0xff]) => Some((bytes, "image/jpeg")),
        "webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => Some((bytes, "image/webp")),
        _ => None,
    }
}

async fn write_profile(State(s): State<Shared>, headers: HeaderMap, Json(body): Json<Profile>) -> Result<Response, Fail> {
    let name = member(&s, &headers)?;
    let display = body.display.trim();
    if !(1..=24).contains(&display.chars().count()) || display.chars().any(char::is_control) {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "Name: 1 to 24 characters"));
    }
    let picture = match body.picture.as_deref() {
        None => None,
        Some("") => Some(None),
        Some(url) => Some(Some(decode_picture(url).ok_or_else(|| Fail::new(StatusCode::BAD_REQUEST, "That picture is too large or not a PNG, JPEG or WebP"))?)),
    };
    {
        let db = s.accounts.db.lock().unwrap();
        db.execute("insert into profiles (name, display) values (?1, ?2) on conflict(name) do update set display = ?2", (&name, display))?;
        if let Some(picture) = picture {
            let (bytes, mime) = picture.map_or((None, None), |(b, m)| (Some(b), Some(m)));
            db.execute("update profiles set picture = ?2, mime = ?3, rev = ?4 where name = ?1", (&name, bytes, mime, now()))?;
        }
    }
    Ok(profile_of(&s, &name))
}

pub fn routes() -> Router<Shared> {
    Router::new()
        .route("/api/me", get(me))
        .route("/api/profile", get(read_profile).post(write_profile))
        .route("/api/profile/picture", get(read_picture))
        .route("/api/register", post(register))
        .route("/api/login", post(login))
        .route("/api/cloud-login", post(cloud_login))
        .route("/api/logout", post(logout))
        .route("/api/phone-login", post(phone_login))
        .route("/api/progress", get(read_progress).post(write_progress))
}
