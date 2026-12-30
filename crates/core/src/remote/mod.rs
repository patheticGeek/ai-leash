//! The phone app's side of this computer (Settings > Connectivity,
//! `docs/features/connectivity.md`): a server that paired phones connect to
//! over the local network or Tailscale, to hear which threads need the user
//! and answer from there. Off until the user turns it on.
//!
//! - `hub`: what the phones are told, and the only hook into the rest of the
//!   app.
//! - `server`: the WebSocket.
//! - `tls`: the certificate it's encrypted with.
//! - `pairing`: requests and tokens (`db/paired_phones.rs` keeps the phones,
//!   and what the user lets each do).
//! - `discovery`: the announcement on the network, and this computer's
//!   addresses.
//!
//! What both sides say is `ai_leash_protocol::remote`. This file holds the
//! settings, starts and stops the server, and has what Settings follows and
//! calls: the topic `connectivity` and its methods.

mod discovery;
#[cfg(test)]
mod end_to_end;
mod hub;
pub(crate) use hub::{ERROR_CHARS, REPLY_UNITS};
mod pairing;
mod server;
mod tls;

pub use hub::{
    on_board_changed, on_projects_changed, on_prompt_asked, on_prompt_resolved, on_threads_changed,
    on_turn_changed, on_turn_finished,
};
pub(crate) use server::MAX_MESSAGE_BYTES;

use crate::app_context::AppContext;
use crate::db;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::state::AppState;
use crate::uploads;
use ai_leash_protocol::connectivity::*;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::preferences::SendsToPhones;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::remote::AccessLevel;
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

/// What phones are told besides how the threads are, as `remote.json` has it.
/// `hub` leaves the rest out, whatever a phone would do with it.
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
    /// Held while `Connectivity` is read and told.
    told: Mutex<()>,
}

/// What each paired phone may do, as the database had it when a phone last
/// connected, or as the user changed it since. A connection looks for every
/// message, and mustn't wait for the database.
#[derive(Default)]
struct AccessByPhone {
    by_phone: Mutex<HashMap<String, AccessLevel>>,
    /// Held while it's read anew, so that an older read can't undo a newer one.
    reading: Mutex<()>,
}

impl AccessByPhone {
    /// None: the phone isn't paired (any more).
    fn of(&self, phone_id: &str) -> Option<AccessLevel> {
        self.by_phone.lock().unwrap().get(phone_id).copied()
    }
}

/// Brings `Remote::access` in line with the database, and has the phones for
/// which that's news look again. It stays as it was if that can't be read.
fn sync_access(state: &AppState) -> Result<(), String> {
    let access = &state.remote.access;
    let _reading = access.reading.lock().unwrap();
    let phones = db::list_phones(&state.db)?.into_iter();
    let now: HashMap<_, _> = phones.map(|phone| (phone.id, phone.access)).collect();
    let before = std::mem::replace(&mut *access.by_phone.lock().unwrap(), now);
    for (phone_id, was) in before {
        if access.of(&phone_id) != Some(was) {
            state.remote.hub.on_access_changed(&phone_id);
        }
    }
    Ok(())
}

/// Phone `phone_id` may do `now` (None: nothing, it's gone): what the database
/// was just told, so it counts even if that can't be read back.
fn keep_access(state: &AppState, phone_id: &str, now: Option<AccessLevel>) {
    let access = &state.remote.access;
    let _reading = access.reading.lock().unwrap();
    let was = {
        let mut by_phone = access.by_phone.lock().unwrap();
        match now {
            Some(now) => by_phone.insert(phone_id.to_string(), now),
            None => by_phone.remove(phone_id),
        }
    };
    if was.is_some() && was != now {
        state.remote.hub.on_access_changed(phone_id);
    }
}

impl Remote {
    fn version(&self) -> String {
        self.version.get().cloned().unwrap_or_default()
    }

    fn id(&self) -> String {
        self.settings.lock().unwrap().id.clone()
    }

    pub(crate) fn sends(&self) -> SendsToPhones {
        let send = self.settings.lock().unwrap().send;
        SendsToPhones {
            finished: send.finished,
            failed: send.failed,
            usage_limit: send.usage_limit,
            prompts: send.prompts,
        }
    }
}

impl Remote {
    /// Whether phones hear of permission requests and questions (Settings >
    /// Connectivity).
    pub(crate) fn sends_prompts(&self) -> bool {
        self.sends().prompts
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

/// Tells what Settings > Connectivity shows, as it is now.
fn tell(ctx: &AppContext) {
    let state = &ctx.state;
    if state.topics.is_followed::<ConnectivityTopic>("") {
        let _telling = state.remote.told.lock().unwrap();
        let connectivity = Box::new(connectivity(state));
        let event = ConnectivityEvent::Changed { connectivity };
        state.topics.tell::<ConnectivityTopic>("", event);
    }
}

/// `tell`, from where nothing may wait for the disk and the network.
fn changed(ctx: &AppContext) {
    let of = ctx.clone();
    ctx.spawn_blocking(move || tell(&of));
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

fn connectivity(state: &AppState) -> Connectivity {
    let remote = &state.remote;
    let settings = remote.settings.lock().unwrap().clone();
    let port = remote.running.lock().unwrap().as_ref().map(|r| r.port);
    let addresses = match port {
        Some(_) => discovery::addresses(),
        None => Default::default(),
    };
    let at = |ip: Option<Ipv4Addr>| Some(format!("{}:{}", ip?, port?));
    let connected = remote.connected.lock().unwrap().clone();
    Connectivity {
        is_enabled: settings.enabled,
        is_discoverable: settings.discoverable,
        sends: remote.sends(),
        device_name: settings.device_name,
        default_name: default_name(),
        lan_address: at(addresses.lan),
        tailscale_address: at(addresses.tailscale),
        error: remote.error.lock().unwrap().clone(),
        requests: remote.pairing.requests(),
        phones: db::list_phones(&state.db)
            .unwrap_or_default()
            .into_iter()
            .map(|phone| PairedPhone {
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
        changed(ctx);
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
                    uploads::drop_unfinished(&self.ctx, &self.phone_id);
                }
            }
        }
        let (ctx, id) = (self.ctx.clone(), std::mem::take(&mut self.phone_id));
        self.ctx.spawn_blocking(move || {
            db::saw_phone(&ctx.state.db, &id);
            tell(&ctx);
        });
    }
}

impl Follow for ConnectivityTopic {
    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<Connectivity> {
        let state = ctx.state.clone();
        blocking(move || {
            let _telling = state.remote.told.lock().unwrap();
            Ok(connectivity(&state))
        })
        .await
    }

    /// Each has all of it.
    fn join(waiting: &mut ConnectivityEvent, next: ConnectivityEvent) -> Join<ConnectivityEvent> {
        *waiting = next;
        Join::Joined
    }
}

fn update(ctx: &AppContext, patch: UpdateConnectivityParams) -> Answer<()> {
    let state = &ctx.state;
    let (before, now) = {
        let mut settings = state.remote.settings.lock().unwrap();
        let mut next = settings.clone();
        next.enabled = patch.is_enabled.unwrap_or(next.enabled);
        next.discoverable = patch.is_discoverable.unwrap_or(next.discoverable);
        if let Some(name) = patch.device_name {
            next.device_name = name.trim().to_string();
        }
        let sends = patch.sends.unwrap_or_default();
        let send = &mut next.send;
        for (switch, value) in [
            (&mut send.finished, sends.finished),
            (&mut send.failed, sends.failed),
            (&mut send.usage_limit, sends.usage_limit),
            (&mut send.prompts, sends.prompts),
        ] {
            *switch = value.unwrap_or(*switch);
        }
        save(ctx, &next).map_err(|e| e.to_string())?;
        (std::mem::replace(&mut *settings, next.clone()), next)
    };
    if now.send.prompts != before.send.prompts {
        state.remote.hub.on_sends_prompts_changed();
        state.topics.start_over::<PromptsTopic>("");
    }
    if now.send != before.send {
        crate::preferences::sends_changed(ctx);
    }
    if now.device_name != before.device_name || now.discoverable != before.discoverable {
        reannounce(state);
    }
    apply(ctx);
    tell(ctx);
    Ok(())
}

impl Handle for ConnectivityUpdate {
    async fn handle(ctx: &AppContext, _: &Caller, p: UpdateConnectivityParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || update(&ctx, p).map(|()| Empty {})).await
    }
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

fn answer(ctx: &AppContext, request_id: &str, is_allowed: bool) -> Answer<()> {
    let is_answered = ctx.state.remote.pairing.answer(request_id, is_allowed);
    if is_answered && is_allowed {
        stop_being_found(ctx);
    }
    tell(ctx);
    if is_answered {
        Ok(())
    } else {
        Err(HostError::not_found(
            "That request is gone: the phone stopped waiting.",
        ))
    }
}

impl Handle for ConnectivityAnswerRequest {
    async fn handle(ctx: &AppContext, _: &Caller, p: AnswerPairRequestParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || answer(&ctx, &p.request_id, p.is_allowed).map(|()| Empty {})).await
    }
}

/// Forgets a phone and closes its connection.
fn revoke(ctx: &AppContext, phone_id: &str) -> Answer<()> {
    db::delete_phone(&ctx.state.db, phone_id)?;
    keep_access(&ctx.state, phone_id, None);
    tell(ctx);
    Ok(())
}

impl Handle for ConnectivityRevokePhone {
    async fn handle(ctx: &AppContext, _: &Caller, p: PhoneParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || revoke(&ctx, &p.phone_id).map(|()| Empty {})).await
    }
}

fn set_access(ctx: &AppContext, phone_id: &str, access: AccessLevel) -> Answer<()> {
    if !db::set_phone_access(&ctx.state.db, phone_id, access)? {
        return Err(HostError::not_found("That phone is no longer paired."));
    }
    let now = match access {
        AccessLevel::ReadWrite => AccessLevel::ReadWrite,
        AccessLevel::Read | AccessLevel::Unknown => AccessLevel::Read,
    };
    keep_access(&ctx.state, phone_id, Some(now));
    tell(ctx);
    Ok(())
}

impl Handle for ConnectivitySetPhoneAccess {
    async fn handle(ctx: &AppContext, _: &Caller, p: SetPhoneAccessParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || set_access(&ctx, &p.phone_id, p.access).map(|()| Empty {})).await
    }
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
