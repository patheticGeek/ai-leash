//! The phone app's side of this computer (Settings > Connectivity,
//! `docs/features/connectivity.md`): a server that paired phones connect to
//! over the local network or Tailscale, to hear which threads need the user
//! and answer from there. Off until the user turns it on.
//!
//! - `hub`: what the phones are told, and the only hook into the rest of the
//!   app.
//! - `server`: the WebSocket.
//! - `tls`: the certificate it's encrypted with.
//! - `rpc`: what a phone asks for and follows, and whether it may.
//! - `transcript`: a thread as a phone reads it.
//! - `compose`: writing in one from a phone.
//! - `new_thread`: starting one from there.
//! - `thread_actions`: renaming, finishing and deleting one, and side threads.
//! - `usage_limits`: how much of an agent's limits is used, and resuming.
//! - `board`: a project's board, its tasks and epics, and starting tasks.
//! - `review`: what changed in a checkout, and the comments on it.
//! - `files`: a checkout's files, to look at.
//! - `git`: its branches, and its project's worktrees.
//! - `pairing`: requests and tokens (`db/paired_phones.rs` keeps the phones).
//! - `discovery`: the announcement on the network, and this computer's
//!   addresses.
//!
//! What both sides say is `ai_leash_protocol::remote`. This file holds the
//! settings, starts and stops the server, and has the commands Settings calls.

mod board;
mod compose;
mod discovery;
mod drafts;
#[cfg(test)]
mod end_to_end;
mod files;
mod git;
mod hub;
mod new_thread;
mod pairing;
mod preferences;
mod review;
mod rpc;
mod server;
mod thread_actions;
mod tls;
mod transcript;
mod usage_limits;

pub use ai_leash_protocol::remote::AccessLevel;
pub use hub::{
    on_history_replaced, on_message_saved, on_project_opened, on_turn_finished, set_nav_projects,
    NavProject, PhoneSink,
};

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
    /// `RemoteHost::id`: random, made when the server first starts. No secret:
    /// it's announced with the name.
    id: String,
    /// Phones may connect: the server is up.
    enabled: bool,
    /// It's announced on the network, while phones may connect.
    discoverable: bool,
    /// Empty: `default_name`.
    device_name: String,
    /// The port it got the first time, kept so that the address a phone
    /// remembers (or the user let through a firewall) stays right.
    port: Option<u16>,
    #[serde(flatten)]
    send: SendToPhones,
}

/// What phones are told besides how the threads are. `hub` leaves the rest
/// out, whatever a phone would do with it.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct SendToPhones {
    #[serde(rename = "sendFinished")]
    finished: bool,
    #[serde(rename = "sendFailed")]
    failed: bool,
    #[serde(rename = "sendUsageLimit")]
    usage_limit: bool,
    /// Permission requests and questions. Off, a phone still sees that a
    /// thread waits.
    #[serde(rename = "sendPrompts")]
    prompts: bool,
}

impl Default for SendToPhones {
    fn default() -> Self {
        Self {
            finished: true,
            failed: true,
            usage_limit: true,
            prompts: true,
        }
    }
}

impl Settings {
    /// `enabled` used to mean both: a file from then has no `discoverable`.
    fn read(text: &str) -> Option<Self> {
        let mut json: serde_json::Value = serde_json::from_str(text).ok()?;
        if json.get("discoverable").is_none() {
            json["discoverable"] = json["enabled"].as_bool().unwrap_or_default().into();
        }
        serde_json::from_value(json).ok()
    }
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
    access: AccessByPhone,
    /// Held while a phone's new thread is created (`new_thread`).
    starting: tokio::sync::Mutex<()>,
}

/// What each phone that connected since the start may do, as the database has
/// it: a connection asks for every message, and mustn't wait for that.
#[derive(Default)]
struct AccessByPhone {
    by_phone: Mutex<HashMap<String, AccessLevel>>,
    /// Held while the database and `by_phone` are brought in line, so an older
    /// read can't undo a newer change.
    changing: Mutex<()>,
}

impl AccessByPhone {
    /// None: the phone isn't paired (any more).
    fn of(&self, phone_id: &str) -> Option<AccessLevel> {
        self.by_phone.lock().unwrap().get(phone_id).copied()
    }

    /// Runs `change` on the database, and keeps what the phone may do after.
    fn after(
        &self,
        phone_id: &str,
        change: impl FnOnce() -> Result<Option<AccessLevel>, String>,
    ) -> Result<Option<AccessLevel>, String> {
        let _changing = self.changing.lock().unwrap();
        let access = change()?;
        let mut by_phone = self.by_phone.lock().unwrap();
        match access {
            Some(access) => by_phone.insert(phone_id.to_string(), access),
            None => by_phone.remove(phone_id),
        };
        Ok(access)
    }

    /// Of a phone that connects.
    fn load(&self, db: &db::Db, phone_id: &str) -> Option<AccessLevel> {
        self.after(phone_id, || Ok(db::phone_access(db, phone_id)))
            .ok()?
    }
}

impl Remote {
    fn version(&self) -> String {
        self.version.get().cloned().unwrap_or_default()
    }

    fn id(&self) -> String {
        self.settings.lock().unwrap().id.clone()
    }

    fn sends(&self) -> SendToPhones {
        self.settings.lock().unwrap().send
    }
}

struct Running {
    port: u16,
    task: JoinHandle<()>,
    /// Dropping it takes it back.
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
    discoverable: bool,
    #[serde(flatten)]
    send: SendToPhones,
    /// Empty: `default_name`.
    device_name: String,
    default_name: String,
    /// `ip:port`, while the server is up.
    lan_address: Option<String>,
    tailscale_address: Option<String>,
    error: Option<String>,
    /// Phones waiting to be allowed or denied, oldest first.
    requests: Vec<pairing::PairRequest>,
    phones: Vec<Phone>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Phone {
    id: String,
    name: String,
    is_connected: bool,
    /// Both epoch seconds.
    paired_at: i64,
    last_seen_at: i64,
    access: AccessLevel,
}

fn settings_path(ctx: &AppContext) -> PathBuf {
    ctx.paths.versioned_file("remote", "json")
}

/// The name until the user gives one.
fn default_name() -> String {
    let hostname = sysinfo::System::host_name().unwrap_or_else(|_| "This computer".into());
    name_for_build(hostname, cfg!(debug_assertions))
}

/// A dev build can run next to an installed one (`paths::versioned_file`), and
/// a phone's list has to tell them apart.
fn name_for_build(hostname: String, is_dev: bool) -> String {
    if is_dev {
        format!("{hostname} (dev)")
    } else {
        hostname
    }
}

/// What this computer calls itself to phones.
fn device_name(state: &AppState) -> String {
    let settings = state.remote.settings.lock().unwrap();
    match settings.device_name.trim() {
        "" => default_name(),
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
        .and_then(|s| Settings::read(&s))
        .unwrap_or_default();
    *remote.settings.lock().unwrap() = saved;
    hub::start(ctx);
    apply(ctx);
}

/// At exit.
pub fn stop(state: &AppState) {
    state.remote.running.lock().unwrap().take();
    // The connections end with the app, too late to write anything.
    for id in state.remote.connected.lock().unwrap().keys() {
        db::saw_phone(&state.db, id);
    }
}

/// Brings the server in line with the settings.
fn apply(ctx: &AppContext) {
    let remote = &ctx.state.remote;
    let mut running = remote.running.lock().unwrap();
    let settings = remote.settings.lock().unwrap().clone();
    if !settings.enabled {
        running.take();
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
    let tls = tls::acceptor(&ctx.paths.versioned_file("remote-certificate", "pem"))?;
    let listener = bind(port)?;
    // tokio takes only a non-blocking one.
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    {
        let mut settings = state.remote.settings.lock().unwrap();
        if settings.port != Some(port) || settings.id.is_empty() {
            settings.port = Some(port);
            if settings.id.is_empty() {
                settings.id = uuid::Uuid::new_v4().to_string();
            }
            save(ctx, &settings)?;
        }
    }
    let (announcement, error) = announce(state, port);
    let running = Running {
        port,
        task: ctx.spawn(server::run(ctx.clone(), listener, tls)),
        announcement,
    };
    Ok((running, error))
}

/// If the user wants it announced.
fn announce(state: &AppState, port: u16) -> (Option<Announcement>, Option<String>) {
    if !state.remote.settings.lock().unwrap().discoverable {
        return (None, None);
    }
    match Announcement::new(&device_name(state), port, &state.remote.id()) {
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
    let connected = remote.connected.lock().unwrap().clone();
    RemoteStatus {
        enabled: settings.enabled,
        discoverable: settings.discoverable,
        send: settings.send,
        device_name: settings.device_name,
        default_name: default_name(),
        lan_address: at(addresses.lan),
        tailscale_address: at(addresses.tailscale),
        error: remote.error.lock().unwrap().clone(),
        requests: remote.pairing.requests(),
        phones: db::list_phones(&state.db)
            .into_iter()
            .map(|phone| Phone {
                is_connected: connected.contains_key(&phone.id),
                id: phone.id,
                name: phone.name,
                paired_at: phone.paired_at,
                last_seen_at: phone.last_seen_at,
                access: phone.access,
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
        stop_being_found(ctx);
        emit_changed(ctx);
        Self {
            ctx: ctx.clone(),
            phone_id: phone_id.to_string(),
        }
    }
}

/// Being found is for getting a device connected; once one is allowed or
/// connects, it's over. The caller says that the status changed.
fn stop_being_found(ctx: &AppContext) {
    {
        let mut settings = ctx.state.remote.settings.lock().unwrap();
        if !settings.discoverable {
            return;
        }
        settings.discoverable = false;
        if let Err(e) = save(ctx, &settings) {
            eprintln!("[remote] couldn't save the settings: {e}");
        }
    }
    // Taking the announcement back waits for the network.
    let state = ctx.state.clone();
    ctx.spawn_blocking(move || reannounce(&state));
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
        let (ctx, id) = (self.ctx.clone(), std::mem::take(&mut self.phone_id));
        self.ctx.spawn_blocking(move || {
            db::saw_phone(&ctx.state.db, &id);
            emit_changed(&ctx);
        });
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
    discoverable: Option<bool>,
    device_name: Option<String>,
    send_finished: Option<bool>,
    send_failed: Option<bool>,
    send_usage_limit: Option<bool>,
    send_prompts: Option<bool>,
}

pub async fn set_remote_settings(
    ctx: &AppContext,
    patch: RemoteSettingsPatch,
) -> Result<RemoteStatus, String> {
    let ctx = ctx.clone();
    blocking(move || {
        let state = &ctx.state;
        let (is_announced_anew, is_prompts_changed) = {
            let mut settings = state.remote.settings.lock().unwrap();
            let mut next = settings.clone();
            if let Some(enabled) = patch.enabled {
                next.enabled = enabled;
            }
            if let Some(discoverable) = patch.discoverable {
                next.discoverable = discoverable;
            }
            if let Some(name) = patch.device_name {
                next.device_name = name.trim().to_string();
            }
            let send = &mut next.send;
            for (switch, value) in [
                (&mut send.finished, patch.send_finished),
                (&mut send.failed, patch.send_failed),
                (&mut send.usage_limit, patch.send_usage_limit),
                (&mut send.prompts, patch.send_prompts),
            ] {
                *switch = value.unwrap_or(*switch);
            }
            save(&ctx, &next).map_err(|e| e.to_string())?;
            let is_announced_anew = next.device_name != settings.device_name
                || next.discoverable != settings.discoverable;
            let is_prompts_changed = next.send.prompts != settings.send.prompts;
            *settings = next;
            (is_announced_anew, is_prompts_changed)
        };
        if is_prompts_changed {
            state.remote.hub.on_sends_prompts_changed();
        }
        if is_announced_anew {
            reannounce(state);
        }
        apply(&ctx);
        emit_changed(&ctx);
        Ok(status(state))
    })
    .await
}

/// Announces the new name, or stops announcing. Connected phones have the
/// name from their next connect.
fn reannounce(state: &AppState) {
    if let Some(running) = &mut *state.remote.running.lock().unwrap() {
        running.announcement = None;
        let (announcement, error) = announce(state, running.port);
        running.announcement = announcement;
        *state.remote.error.lock().unwrap() = error;
    }
}

/// The user's answer to a phone that asked to connect.
pub fn answer_pair_request(ctx: &AppContext, id: String, is_allowed: bool) -> Result<(), String> {
    let is_answered = ctx.state.remote.pairing.answer(&id, is_allowed);
    if is_answered && is_allowed {
        stop_being_found(ctx);
    }
    emit_changed(ctx);
    if is_answered {
        Ok(())
    } else {
        Err("That request is gone: the phone stopped waiting.".into())
    }
}

/// Forgets a phone and closes its connection.
pub async fn revoke_phone(ctx: &AppContext, id: String) -> Result<RemoteStatus, String> {
    let ctx = ctx.clone();
    blocking(move || {
        let state = &ctx.state;
        state.remote.access.after(&id, || {
            db::delete_phone(&state.db, &id)?;
            Ok(None)
        })?;
        state.remote.hub.revoke(&id);
        emit_changed(&ctx);
        Ok(status(state))
    })
    .await
}

/// What a phone may do from now on, also while it's connected.
pub async fn set_phone_access(
    ctx: &AppContext,
    id: String,
    access: AccessLevel,
) -> Result<RemoteStatus, String> {
    let ctx = ctx.clone();
    blocking(move || {
        let state = &ctx.state;
        let change = || db::set_phone_access(&state.db, &id, access);
        if state.remote.access.after(&id, change)?.is_none() {
            return Err("That phone is no longer paired.".into());
        }
        state.remote.hub.on_access_changed(&id);
        emit_changed(&ctx);
        Ok(status(state))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_from_before_the_switches_were_split_keep_both() {
        let on = Settings::read(r#"{"enabled":true,"deviceName":"Desk","port":4000}"#).unwrap();
        assert!(on.enabled && on.discoverable);
        assert_eq!((on.device_name.as_str(), on.port), ("Desk", Some(4000)));
        let off = Settings::read(r#"{"enabled":false}"#).unwrap();
        assert!(!off.enabled && !off.discoverable);
        // From then on they're their own.
        let split = serde_json::to_string(&Settings {
            enabled: true,
            ..Default::default()
        });
        let split = Settings::read(&split.unwrap()).unwrap();
        assert!(split.enabled && !split.discoverable);
    }

    /// A file from before the switches has none of them.
    #[test]
    fn phones_are_told_everything_until_the_user_says_otherwise() {
        let old = Settings::read(r#"{"enabled":true,"discoverable":false}"#).unwrap();
        assert_eq!(old.send, SendToPhones::default());
        let quiet = Settings {
            send: SendToPhones {
                prompts: false,
                ..Default::default()
            },
            ..Default::default()
        };
        let text = serde_json::to_string(&quiet).unwrap();
        assert!(text.contains(r#""sendPrompts":false"#), "{text}");
        assert_eq!(Settings::read(&text).unwrap(), quiet);
    }

    #[test]
    fn a_device_that_connects_ends_being_found() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        let path = settings_path(&t.ctx);
        stop_being_found(&t.ctx);
        assert!(!path.exists());
        {
            let mut settings = state.remote.settings.lock().unwrap();
            settings.enabled = true;
            settings.discoverable = true;
        }
        stop_being_found(&t.ctx);
        let saved = Settings::read(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(saved.enabled && !saved.discoverable);
        assert_eq!(*state.remote.settings.lock().unwrap(), saved);
    }

    #[test]
    fn a_dev_build_says_so_unless_the_user_named_it() {
        assert_eq!(name_for_build("desk".into(), true), "desk (dev)");
        assert_eq!(name_for_build("desk".into(), false), "desk");

        let state = crate::thread::tests::test_state();
        assert_eq!(device_name(&state), default_name());
        state.remote.settings.lock().unwrap().device_name = "Studio".into();
        assert_eq!(device_name(&state), "Studio");
    }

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
