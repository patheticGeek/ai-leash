//! The phone app's side of this computer (Settings > Connectivity,
//! `docs/features/connectivity.md`): a server that paired phones connect to
//! over the local network or Tailscale, to hear which threads need the user
//! and answer from there. Off until the user turns it on.
//!
//! - `hub`: what the phones are told, and the only hook into the rest of the
//!   app.
//! - `server`: the WebSocket.
//! - `pairing`: codes and tokens (`db/paired_phones.rs` keeps the phones).
//! - `discovery`: the announcement on the network, and this computer's
//!   addresses.
//!
//! What both sides say is `ai_leash_protocol::remote`. This file holds the
//! settings, starts and stops the server, and has the commands Settings calls.

mod discovery;
mod hub;
mod pairing;
mod server;

pub use hub::{on_turn_finished, PhoneSink};

use crate::app_context::AppContext;
use crate::db;
use crate::state::{blocking, AppState};
use discovery::Announcement;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io;
use std::net::{Ipv4Addr, TcpListener};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tokio::task::JoinHandle;

/// In `remote.json` rather than with the preferences: it's about this
/// computer, not about how one window looks.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    enabled: bool,
    /// Empty: the hostname.
    device_name: String,
    /// The port it got the first time, kept so that the address a phone
    /// remembers (or the user let through a firewall) stays right.
    port: Option<u16>,
}

/// In `AppState::remote`.
#[derive(Default)]
pub struct Remote {
    /// The host app's, which it tells phones (`init`).
    version: OnceLock<String>,
    settings: Mutex<Settings>,
    /// Set while the server is up.
    running: Mutex<Option<Running>>,
    /// Why it isn't up, or can't be found, though it's on.
    error: Mutex<Option<String>>,
    hub: hub::Hub,
    pairing: pairing::Pairing,
    /// Connections per paired phone.
    connected: Mutex<HashMap<String, usize>>,
}

impl Remote {
    fn version(&self) -> String {
        self.version.get().cloned().unwrap_or_default()
    }
}

struct Running {
    port: u16,
    task: JoinHandle<()>,
    /// Dropping it takes it back.
    #[allow(dead_code)]
    announcement: Option<Announcement>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// Settings > Connectivity's data (`RemoteStatus` in `@ai-leash/core/types`).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    enabled: bool,
    /// Empty: the hostname.
    device_name: String,
    hostname: String,
    /// `ip:port`, while the server is up.
    lan_address: Option<String>,
    tailscale_address: Option<String>,
    error: Option<String>,
    /// While a phone can be paired.
    pairing_code: Option<String>,
    /// The last code stopped working after too many wrong ones.
    is_pairing_blocked: bool,
    phones: Vec<Phone>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Phone {
    id: String,
    name: String,
    is_connected: bool,
    /// Epoch seconds.
    last_seen_at: i64,
}

fn settings_path(ctx: &AppContext) -> PathBuf {
    ctx.paths.versioned_file("remote", "json")
}

fn hostname() -> String {
    sysinfo::System::host_name().unwrap_or_else(|_| "This computer".into())
}

/// What this computer calls itself to phones.
fn device_name(state: &AppState) -> String {
    let settings = state.remote.settings.lock().unwrap();
    match settings.device_name.trim() {
        "" => hostname(),
        name => name.to_string(),
    }
}

/// Settings reads the status again.
fn emit_changed(ctx: &AppContext) {
    let _ = ctx.emit("remote://changed", ());
}

/// At startup: follows the events phones hear about, and starts the server
/// if it was left on. `version` is the host app's.
pub fn init(ctx: &AppContext, version: String) {
    let remote = &ctx.state.remote;
    let _ = remote.version.set(version);
    let saved = std::fs::read_to_string(settings_path(ctx))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    *remote.settings.lock().unwrap() = saved;
    hub::start(ctx);
    apply(ctx);
}

/// At exit.
pub fn stop(state: &AppState) {
    state.remote.running.lock().unwrap().take();
}

/// Brings the server in line with the settings.
fn apply(ctx: &AppContext) {
    let remote = &ctx.state.remote;
    let mut running = remote.running.lock().unwrap();
    let settings = remote.settings.lock().unwrap().clone();
    if !settings.enabled {
        running.take();
        remote.pairing.cancel();
        *remote.error.lock().unwrap() = None;
        return;
    }
    if running.is_some() {
        return;
    }
    let error = match start(ctx, settings.port) {
        Ok((started, error)) => {
            *running = Some(started);
            error
        }
        Err(e) => Some(format!("Couldn't start listening: {e}")),
    };
    *remote.error.lock().unwrap() = error;
}

/// The server, with what's wrong if it's up but can't be found.
fn start(ctx: &AppContext, port: Option<u16>) -> io::Result<(Running, Option<String>)> {
    let state = &ctx.state;
    let listener = bind(port)?;
    // tokio takes only a non-blocking one.
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    {
        let mut settings = state.remote.settings.lock().unwrap();
        if settings.port != Some(port) {
            settings.port = Some(port);
            save(ctx, &settings)?;
        }
    }
    let (announcement, error) = announce(state, port);
    let running = Running {
        port,
        task: ctx.spawn(server::run(ctx.clone(), listener)),
        announcement,
    };
    Ok((running, error))
}

fn announce(state: &AppState, port: u16) -> (Option<Announcement>, Option<String>) {
    match Announcement::new(&device_name(state), port) {
        Ok(announcement) => (Some(announcement), None),
        Err(e) => (
            None,
            Some(format!(
                "Phones can't find this computer by themselves ({e}), but can connect to its address."
            )),
        ),
    }
}

/// On `port` if it's free, else on one the system picks.
fn bind(port: Option<u16>) -> io::Result<TcpListener> {
    if let Some(port) = port {
        match TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)) {
            Err(e) if e.kind() == io::ErrorKind::AddrInUse => {}
            bound => return bound,
        }
    }
    TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))
}

fn save(ctx: &AppContext, settings: &Settings) -> io::Result<()> {
    std::fs::write(settings_path(ctx), serde_json::to_string_pretty(settings)?)
}

fn status(state: &AppState) -> RemoteStatus {
    let remote = &state.remote;
    let settings = remote.settings.lock().unwrap().clone();
    let port = remote.running.lock().unwrap().as_ref().map(|r| r.port);
    let addresses = match port {
        Some(_) => discovery::addresses(),
        None => Default::default(),
    };
    let at = |ip: Option<Ipv4Addr>| Some(format!("{}:{}", ip?, port?));
    let pairing = remote.pairing.status();
    let connected = remote.connected.lock().unwrap().clone();
    RemoteStatus {
        enabled: settings.enabled,
        device_name: settings.device_name,
        hostname: hostname(),
        lan_address: at(addresses.lan),
        tailscale_address: at(addresses.tailscale),
        error: remote.error.lock().unwrap().clone(),
        pairing_code: pairing.code,
        is_pairing_blocked: pairing.is_blocked,
        phones: db::list_phones(&state.db)
            .into_iter()
            .map(|phone| Phone {
                is_connected: connected.contains_key(&phone.id),
                id: phone.id,
                name: phone.name,
                last_seen_at: phone.last_seen_at,
            })
            .collect(),
    }
}

/// Counts a phone as connected for as long as it lives.
struct Connected {
    ctx: AppContext,
    phone_id: String,
}

impl Connected {
    fn new(ctx: &AppContext, phone_id: &str) -> Self {
        let mut connected = ctx.state.remote.connected.lock().unwrap();
        *connected.entry(phone_id.to_string()).or_default() += 1;
        drop(connected);
        emit_changed(ctx);
        Self {
            ctx: ctx.clone(),
            phone_id: phone_id.to_string(),
        }
    }
}

impl Drop for Connected {
    fn drop(&mut self) {
        {
            let mut connected = self.ctx.state.remote.connected.lock().unwrap();
            if let Some(count) = connected.get_mut(&self.phone_id) {
                *count -= 1;
                if *count == 0 {
                    connected.remove(&self.phone_id);
                }
            }
        }
        emit_changed(&self.ctx);
    }
}

pub async fn get_remote_status(ctx: &AppContext) -> Result<RemoteStatus, String> {
    let state = ctx.state.clone();
    blocking(move || Ok(status(&state))).await
}

/// What's left out stays as it is.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSettingsPatch {
    enabled: Option<bool>,
    device_name: Option<String>,
}

pub async fn set_remote_settings(
    ctx: &AppContext,
    patch: RemoteSettingsPatch,
) -> Result<RemoteStatus, String> {
    let ctx = ctx.clone();
    blocking(move || {
        let state = &ctx.state;
        let is_renamed = {
            let mut settings = state.remote.settings.lock().unwrap();
            let mut next = settings.clone();
            if let Some(enabled) = patch.enabled {
                next.enabled = enabled;
            }
            if let Some(name) = patch.device_name {
                next.device_name = name.trim().to_string();
            }
            save(&ctx, &next).map_err(|e| e.to_string())?;
            let is_renamed = next.device_name != settings.device_name;
            *settings = next;
            is_renamed
        };
        if is_renamed {
            reannounce(state);
        }
        apply(&ctx);
        emit_changed(&ctx);
        Ok(status(state))
    })
    .await
}

/// Announces the new name. Connected phones have it from their next connect.
fn reannounce(state: &AppState) {
    if let Some(running) = &mut *state.remote.running.lock().unwrap() {
        running.announcement = None;
        let (announcement, error) = announce(state, running.port);
        running.announcement = announcement;
        *state.remote.error.lock().unwrap() = error;
    }
}

pub async fn start_pairing(ctx: &AppContext) -> Result<RemoteStatus, String> {
    let ctx = ctx.clone();
    blocking(move || {
        let state = &ctx.state;
        if state.remote.running.lock().unwrap().is_none() {
            return Err("Turn on “Let phones find this computer” first".into());
        }
        state.remote.pairing.start()?;
        emit_changed(&ctx);
        Ok(status(state))
    })
    .await
}

/// The code is off the screen: it stops working.
pub fn cancel_pairing(ctx: &AppContext) {
    ctx.state.remote.pairing.cancel();
    emit_changed(ctx);
}

/// Forgets a phone and closes its connection.
pub async fn revoke_phone(ctx: &AppContext, id: String) -> Result<RemoteStatus, String> {
    let ctx = ctx.clone();
    blocking(move || {
        let state = &ctx.state;
        db::delete_phone(&state.db, &id)?;
        state.remote.hub.revoke(&id);
        emit_changed(&ctx);
        Ok(status(state))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_taken_port_is_swapped_for_a_free_one() {
        let first = bind(None).unwrap();
        let taken = first.local_addr().unwrap().port();
        let second = bind(Some(taken)).unwrap();
        assert_ne!(second.local_addr().unwrap().port(), taken);
        drop(first);
        let again = bind(Some(taken)).unwrap();
        assert_eq!(again.local_addr().unwrap().port(), taken);
    }
}
