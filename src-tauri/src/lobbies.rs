// Race lobbies: join with a code, share rules and a countdown, and report profit while playing.
// Kept in memory, so closing the app ends them. Each player's chart reports its own result.
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Datelike, NaiveDate, Weekday};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::server::{Fail, Shared};

const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const SESSIONS: [&str; 4] = ["asia", "london", "ny", "nypm"];
const COUNTDOWN: f64 = 5.0; // seconds between "start" and the race
const GRACE: f64 = 6.0; // seconds after the end in which the last result is still accepted
const KEEP: f64 = 12.0 * 3600.0;

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    duration: i64, // minutes of real time for the whole game
    account: i64,
    drawdown: i64,
    trailing: bool,
    contract: String,
    sessions: Vec<String>,
    max: usize,
    date: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { duration: 15, account: 50000, drawdown: 2000, trailing: true, contract: "NQ".into(), sessions: vec![], max: 4, date: None }
    }
}

#[derive(Clone, Serialize)]
struct Player {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    display: Option<String>, // the account's profile; guests go by their nickname
    #[serde(skip_serializing_if = "Option::is_none")]
    picture: Option<String>,
    host: bool,
    ready: bool,
    equity: Option<f64>,
    trades: u32,
    wins: u32,
    best: f64,
    worst_drawdown: f64,
    position: i32,
    out: bool,
    #[serde(rename = "final")]
    done: bool,
    history: Vec<(i64, f64)>,
}

impl Player {
    fn new(name: &str, host: bool) -> Player {
        Player { name: name.into(), display: None, picture: None, host, ready: host, equity: None, trades: 0, wins: 0, best: 0.0, worst_drawdown: 0.0, position: 0, out: false, done: false, history: vec![] }
    }
}

pub struct Lobby {
    code: String,
    created: f64,
    round: u32,
    settings: Settings,
    start_ts: i64,
    start_at: Option<f64>,
    end_at: Option<f64>,
    players: Vec<Player>, // in join order
    chat: Vec<(String, String)>,
}

fn now() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

impl Lobby {
    fn status(&self) -> &'static str {
        let (Some(start), Some(end)) = (self.start_at, self.end_at) else { return "waiting" };
        let t = now();
        if t < start {
            "countdown"
        } else if self.players.iter().all(|p| p.done) || t > end + GRACE {
            "done"
        } else {
            "running"
        }
    }

    fn view(&self, me: &str) -> Json<Value> {
        Json(json!({
            "code": self.code, "round": self.round, "status": self.status(), "settings": self.settings,
            "start_ts": self.start_ts, "start_at": self.start_at, "end_at": self.end_at, "now": now(),
            "me": me, "players": self.players, "chat": self.chat,
        }))
    }

    fn player(&mut self, name: &str) -> Result<&mut Player, Fail> {
        self.players.iter_mut().find(|p| p.name == name).ok_or_else(|| Fail::new(StatusCode::FORBIDDEN, "You are not in this lobby"))
    }
}

/// The candle everyone starts on: the chosen date or a random weekday, at 13:30 UTC (around the New York open).
fn start_ts(settings: &Settings, range: (i64, i64)) -> Result<i64, Fail> {
    let (lo, hi) = (range.0 + 8 * 86400, range.1 - 30 * 86400);
    if let Some(date) = &settings.date {
        let day = NaiveDate::parse_from_str(date, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(13, 30, 0));
        return day
            .map(|d| d.and_utc().timestamp())
            .filter(|ts| (lo..=hi).contains(ts))
            .ok_or_else(|| Fail::new(StatusCode::BAD_REQUEST, "No 1-second data for that date"));
    }
    if hi - lo < 14 * 86400 {
        return Err(Fail::new(StatusCode::CONFLICT, "Not enough 1-second data for a random date"));
    }
    loop {
        let day = DateTime::from_timestamp(rand::random_range(lo..=hi), 0).map(|d| d.date_naive());
        if let Some(day) = day.filter(|d| !matches!(d.weekday(), Weekday::Sat | Weekday::Sun)) {
            return Ok(day.and_hms_opt(13, 30, 0).expect("valid time").and_utc().timestamp());
        }
    }
}

fn name_of(s: &Shared, headers: &HeaderMap) -> Result<String, Fail> {
    s.accounts.user_of(headers).ok_or_else(|| Fail::new(StatusCode::UNAUTHORIZED, "not signed in"))
}

/// A player who has an account, with its profile name and picture.
fn member(s: &Shared, code: &str, name: &str, host: bool) -> Player {
    let mut player = Player::new(name, host);
    let (display, rev) = s.accounts.profile(name);
    player.display = display;
    player.picture = rev.map(|v| format!("/api/lobby/{code}/picture/{name}?v={v}"));
    player
}

async fn picture(State(s): State<Shared>, headers: HeaderMap, Path((code, of)): Path<(String, String)>) -> Result<Response, Fail> {
    let shown = with(&s, &headers, &code, |lobby, name| {
        lobby.player(name)?;
        Ok(lobby.players.iter().any(|p| p.name == of && p.picture.is_some()))
    })?;
    if !shown {
        return Err(Fail::new(StatusCode::NOT_FOUND, "no picture"));
    }
    s.accounts.picture(&of)
}

/// Runs `work` on the lobby with this code, for the signed-in user.
fn with<T>(s: &Shared, headers: &HeaderMap, code: &str, work: impl FnOnce(&mut Lobby, &str) -> Result<T, Fail>) -> Result<T, Fail> {
    let name = name_of(s, headers)?;
    let mut lobbies = s.lobbies.lock().unwrap();
    let lobby = lobbies.get_mut(&code.to_uppercase()).ok_or_else(|| Fail::new(StatusCode::NOT_FOUND, "No lobby with that code"))?;
    work(lobby, &name)
}

async fn create(State(s): State<Shared>, headers: HeaderMap, Json(mut settings): Json<Settings>) -> Result<Json<Value>, Fail> {
    let name = name_of(&s, &headers)?;
    let valid = (1..=240).contains(&settings.duration)
        && (1000..=1_000_000).contains(&settings.account)
        && (100..=1_000_000).contains(&settings.drawdown)
        && (2..=8).contains(&settings.max)
        && ["NQ", "MNQ"].contains(&settings.contract.as_str());
    if !valid {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "Those rules are out of range"));
    }
    settings.sessions.retain(|x| SESSIONS.contains(&x.as_str()));
    let start_ts = start_ts(&settings, s.range_1s)?;
    let mut lobbies = s.lobbies.lock().unwrap();
    lobbies.retain(|_, l| now() - l.created < KEEP);
    if lobbies.len() >= 200 {
        return Err(Fail::new(StatusCode::TOO_MANY_REQUESTS, "Too many lobbies are open"));
    }
    let code: String = (0..6).map(|_| ALPHABET[rand::random_range(0..ALPHABET.len())] as char).collect();
    let lobby = Lobby { code: code.clone(), created: now(), round: 1, settings, start_ts, start_at: None, end_at: None, players: vec![member(&s, &code, &name, true)], chat: vec![] };
    let view = lobby.view(&name);
    lobbies.insert(code, lobby);
    Ok(view)
}

async fn state(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>, Fail> {
    with(&s, &headers, &code, |lobby, name| {
        lobby.player(name)?;
        Ok(lobby.view(name))
    })
}

async fn join(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>, Fail> {
    with(&s, &headers, &code, |lobby, name| {
        if !lobby.players.iter().any(|p| p.name == name) {
            if lobby.status() != "waiting" {
                return Err(Fail::new(StatusCode::CONFLICT, "That race has already started"));
            }
            if lobby.players.len() >= lobby.settings.max {
                return Err(Fail::new(StatusCode::CONFLICT, "That lobby is full"));
            }
            let player = if s.accounts.guest_of(&headers).is_some() { Player::new(name, false) } else { member(&s, &lobby.code, name, false) };
            lobby.players.push(player);
        }
        Ok(lobby.view(name))
    })
}

async fn leave(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>, Fail> {
    let empty = with(&s, &headers, &code, |lobby, name| {
        lobby.player(name)?;
        if ["waiting", "done"].contains(&lobby.status()) {
            let was_host = lobby.players.iter().any(|p| p.name == name && p.host);
            lobby.players.retain(|p| p.name != name);
            if let Some(next) = lobby.players.first_mut().filter(|_| was_host) {
                next.host = true;
                next.ready = true;
            }
        } else {
            lobby.player(name)?.done = true; // leaving mid-race keeps the last result
        }
        Ok(lobby.players.is_empty())
    })?;
    if empty {
        s.lobbies.lock().unwrap().remove(&code.to_uppercase());
    }
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
struct Ready {
    ready: bool,
}

async fn ready(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>, Json(body): Json<Ready>) -> Result<Json<Value>, Fail> {
    with(&s, &headers, &code, |lobby, name| {
        lobby.player(name)?.ready = body.ready;
        Ok(lobby.view(name))
    })
}

#[derive(Deserialize)]
struct Chat {
    text: String,
}

async fn chat(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>, Json(body): Json<Chat>) -> Result<Json<Value>, Fail> {
    let text = body.text.trim().to_string();
    if text.is_empty() || text.chars().count() > 120 {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "Messages are 1 to 120 characters"));
    }
    with(&s, &headers, &code, |lobby, name| {
        lobby.player(name)?;
        lobby.chat.push((name.into(), text));
        let extra = lobby.chat.len().saturating_sub(50);
        lobby.chat.drain(..extra);
        Ok(lobby.view(name))
    })
}

async fn begin(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>, Fail> {
    with(&s, &headers, &code, |lobby, name| {
        if !lobby.player(name)?.host {
            return Err(Fail::new(StatusCode::FORBIDDEN, "Only the host can start"));
        }
        if lobby.status() != "waiting" {
            return Err(Fail::new(StatusCode::CONFLICT, "Already started"));
        }
        if lobby.players.len() < 2 || !lobby.players.iter().all(|p| p.ready) {
            return Err(Fail::new(StatusCode::CONFLICT, "Everyone has to be ready, and you need at least two players"));
        }
        let start = now() + COUNTDOWN;
        lobby.start_at = Some(start);
        lobby.end_at = Some(start + lobby.settings.duration as f64 * 60.0);
        Ok(lobby.view(name))
    })
}

/// Back to the waiting room with the same rules and a new chart date.
async fn again(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>, Fail> {
    let range = s.range_1s;
    with(&s, &headers, &code, |lobby, name| {
        lobby.player(name)?;
        if lobby.status() == "done" {
            lobby.start_ts = start_ts(&lobby.settings, range)?;
            lobby.round += 1;
            lobby.start_at = None;
            lobby.end_at = None;
            lobby.players = lobby.players.iter().map(|p| Player { display: p.display.clone(), picture: p.picture.clone(), ..Player::new(&p.name, p.host) }).collect();
        }
        Ok(lobby.view(name))
    })
}

#[derive(Deserialize)]
struct Report {
    round: u32,
    equity: f64,
    trades: u32,
    wins: u32,
    best: f64,
    worst_drawdown: f64,
    position: i32,
    #[serde(default)]
    out: bool,
    #[serde(default, rename = "final")]
    done: bool,
}

async fn report(State(s): State<Shared>, headers: HeaderMap, Path(code): Path<String>, Json(body): Json<Report>) -> Result<Json<Value>, Fail> {
    with(&s, &headers, &code, |lobby, name| {
        let running = body.round == lobby.round && lobby.status() == "running";
        let (start, end, every) = (lobby.start_at.unwrap_or(0.0), lobby.end_at.unwrap_or(0.0), (lobby.settings.duration / 3).max(2));
        let player = lobby.player(name)?;
        if running && !player.done {
            player.equity = Some(body.equity);
            player.trades = body.trades;
            player.wins = body.wins;
            player.best = body.best;
            player.worst_drawdown = body.worst_drawdown;
            player.position = body.position;
            player.out = body.out;
            player.done = (body.done && now() >= end - 1.0) || body.out;
            let t = (now() - start).round() as i64;
            if player.done || player.history.last().is_none_or(|&(last, _)| t - last >= every) {
                player.history.push((t, body.equity));
            }
        }
        Ok(lobby.view(name))
    })
}

#[derive(Deserialize)]
struct GuestJoin {
    name: String,
    code: String,
    key: String,
}

/// A friend with an invite link joins with just a nickname.
async fn join_as_guest(State(s): State<Shared>, Json(body): Json<GuestJoin>) -> Result<Response, Fail> {
    if !s.invite_key_is(&body.key) {
        return Err(Fail::new(StatusCode::FORBIDDEN, "This invite link no longer works. Ask the host for a new one"));
    }
    let name = body.name.trim();
    if !(2..=16).contains(&name.len()) || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b" _.-".contains(&b)) {
        return Err(Fail::new(StatusCode::BAD_REQUEST, "Nickname: 2 to 16 letters or numbers"));
    }
    let code = body.code.to_uppercase();
    let mut lobbies = s.lobbies.lock().unwrap();
    let lobby = lobbies.get_mut(&code).ok_or_else(|| Fail::new(StatusCode::NOT_FOUND, "That lobby has closed"))?;
    if lobby.status() != "waiting" {
        return Err(Fail::new(StatusCode::CONFLICT, "That race has already started. Try again when it ends"));
    }
    if lobby.players.len() >= lobby.settings.max {
        return Err(Fail::new(StatusCode::CONFLICT, "That lobby is full"));
    }
    if lobby.players.iter().any(|p| p.name.eq_ignore_ascii_case(name)) {
        return Err(Fail::new(StatusCode::CONFLICT, "Someone in this lobby already has that nickname"));
    }
    lobby.players.push(Player::new(name, false));
    let cookie = s.accounts.add_guest(name, &code);
    Ok(([(header::SET_COOKIE, cookie)], Json(json!({ "name": name, "guest": code }))).into_response())
}

pub fn routes() -> Router<Shared> {
    Router::new()
        .route("/api/guest", post(join_as_guest))
        .route("/api/lobby", post(create))
        .route("/api/lobby/{code}", get(state))
        .route("/api/lobby/{code}/join", post(join))
        .route("/api/lobby/{code}/picture/{name}", get(picture))
        .route("/api/lobby/{code}/leave", post(leave))
        .route("/api/lobby/{code}/ready", post(ready))
        .route("/api/lobby/{code}/chat", post(chat))
        .route("/api/lobby/{code}/start", post(begin))
        .route("/api/lobby/{code}/again", post(again))
        .route("/api/lobby/{code}/report", post(report))
}

