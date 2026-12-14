// The "Check for updates" button: looks at the latest GitHub release and installs it. Only files
// signed with the release key are accepted (the public half is in tauri.conf.json).
use std::net::SocketAddr;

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

/// Downloads and runs the new installer. On Windows the app closes, and the installer reopens it.
pub async fn install(State(state): State<Shared>, public: Option<Extension<Public>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Response, Fail> {
    only_here(&public, peer, &headers)?;
    let Some(update) = latest(&state).await? else {
        return Err(Fail::new(StatusCode::CONFLICT, "You already have the latest version"));
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| Fail::new(StatusCode::BAD_GATEWAY, format!("Could not install the update: {e}")))?;
    Ok(Json(json!({})).into_response())
}
