//! Who may connect: a phone asks, the user allows or denies it (Settings >
//! Connectivity > Requests), and an allowed one gets a token of its own that
//! it says from then on.
//!
//! A phone only asks when its user just told it to connect (`Hello::pair`).
//! One that comes back by itself with a token that no longer works is turned
//! away without bothering anyone. One that asks though it's still paired (it
//! lost its token, or added this computer again) is let in by its id, with a new
//! token. So that id is as secret as a token: `phone_id` is all that's kept or
//! shown of it.
//!
//! Phones from before the connection was encrypted said both for anyone on the
//! network to read. The first time such a phone comes encrypted it goes by
//! another id (`DeviceId.kt`) and gets another token, so neither works any more.

use crate::db::{self, Db};
use ai_leash_protocol::remote::{Device, Hello, RefusedReason, TooOld};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

/// How often one address may ask, so nobody on the network can bury the user
/// in toasts: fail2ban's defaults (`maxretry`, `findtime`).
const ASKS: usize = 5;
const ASKS_WITHIN: Duration = Duration::from_secs(10 * 60);
/// A phone names itself; its name shows in Settings and in a toast.
const NAME_CHARS: usize = 60;
/// Its id is 32 random bytes in hex.
const ID_BYTES: usize = 64;

#[derive(Default)]
pub struct Pairing(Mutex<State>);

#[derive(Default)]
struct State {
    /// Oldest first.
    waiting: Vec<Waiting>,
    /// When each address asked lately.
    asked: HashMap<IpAddr, Vec<Instant>>,
}

struct Waiting {
    request: PairRequest,
    device_id: String,
    from: IpAddr,
    answer: oneshot::Sender<bool>,
}

/// As Settings and the toast show it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PairRequest {
    pub id: String,
    pub name: String,
    pub address: String,
}

#[derive(Debug, PartialEq)]
pub enum Admission {
    /// Its token is good.
    Known,
    /// It was allowed before, and needs a new token: this one, which it's
    /// told once.
    Renewed(String),
    /// The user has to say.
    Asks,
}

#[derive(Debug, PartialEq)]
pub struct Refusal {
    pub reason: RefusedReason,
    pub message: String,
}

impl Refusal {
    fn new(reason: RefusedReason, message: String) -> Self {
        Self { reason, message }
    }

    /// `side` is too old for the other. Its phone tells the user by the reason,
    /// or a build from before there were these by the message.
    pub fn too_old(side: TooOld, host: &str) -> Self {
        let (reason, device) = match side {
            TooOld::Us => (RefusedReason::DesktopTooOld, host),
            TooOld::Them => (RefusedReason::PhoneTooOld, "your phone"),
        };
        Self::new(reason, format!("Update AI Leash on {device}."))
    }

    pub fn declined(host: &str) -> Self {
        Self::new(RefusedReason::Declined, format!("{host} declined"))
    }

    pub fn expired(host: &str) -> Self {
        Self::new(
            RefusedReason::Expired,
            format!("Nobody answered on {host} in time. Try again."),
        )
    }

    pub fn too_many(host: &str) -> Self {
        Self::new(
            RefusedReason::TooMany,
            format!("{host} was asked too often. Try again in a few minutes."),
        )
    }

    pub fn removed(host: &str) -> Self {
        Self::new(
            RefusedReason::NotPaired,
            format!("{host} removed this phone. Connect to ask again."),
        )
    }

    pub fn not_saved(host: &str, error: &str) -> Self {
        Self::new(
            RefusedReason::NotPaired,
            format!("{host} couldn't save the pairing: {error}"),
        )
    }
}

/// Whether the phone that said `hello` may stay, or has to ask. `host` is
/// this computer's name, for what a refused one shows.
pub fn admit(db: &Db, hello: &Hello, host: &str, is_encrypted: bool) -> Result<Admission, Refusal> {
    let not_paired = || {
        Refusal::new(
            RefusedReason::NotPaired,
            format!("This phone isn't paired with {host}. Connect to ask."),
        )
    };
    let device = &hello.device;
    if device.id.is_empty() || device.id.len() > ID_BYTES {
        return Err(not_paired());
    }
    let (id, name) = (phone_id(device), name(device));
    let mut is_known = false;
    if let Some(token) = &hello.token {
        // An encrypted phone's id changes only when it wasn't before.
        let is_id_new = db::list_phones(db).iter().all(|phone| phone.id != id);
        is_known = db::touch_phone(db, &hash(token), &id, &name);
        if is_known && !(is_encrypted && is_id_new) {
            return Ok(Admission::Known);
        }
    }
    if !is_known && !hello.pair {
        return Err(not_paired());
    }
    let renewed = new_token()
        .and_then(|token| Ok(db::renew_phone(db, &id, &name, &hash(&token))?.then_some(token)));
    match renewed {
        Ok(Some(token)) => {
            eprintln!("[remote] {name} was allowed before, so it gets a new token");
            Ok(Admission::Renewed(token))
        }
        Ok(None) => Ok(Admission::Asks),
        Err(e) => Err(Refusal::not_saved(host, &e)),
    }
}

/// What this computer knows a phone by: a hash of the id it says, since whoever
/// says that is let in.
pub fn phone_id(device: &Device) -> String {
    hash(&device.id)
}

/// The user allowed `device`: the token it's told once.
pub fn pair(db: &Db, device: &Device) -> Result<String, String> {
    let token = new_token()?;
    db::save_phone(db, &phone_id(device), &name(device), &hash(&token))?;
    Ok(token)
}

impl Pairing {
    /// Puts `device`'s request before the user: its id, and the answer to
    /// wait for. None when `from` asked too often. A phone that asks again
    /// takes its earlier request back.
    pub fn ask(
        &self,
        device: &Device,
        from: IpAddr,
        now: Instant,
    ) -> Option<(PairRequest, oneshot::Receiver<bool>)> {
        let mut state = self.0.lock().unwrap();
        state.asked.retain(|_, times| {
            times.retain(|at| now.duration_since(*at) < ASKS_WITHIN);
            !times.is_empty()
        });
        let times = state.asked.entry(from).or_default();
        if times.len() >= ASKS {
            return None;
        }
        times.push(now);

        let (answer, answered) = oneshot::channel();
        let request = PairRequest {
            id: uuid::Uuid::new_v4().to_string(),
            name: name(device),
            address: from.to_string(),
        };
        state.waiting.retain(|w| w.device_id != device.id);
        state.waiting.push(Waiting {
            request: request.clone(),
            device_id: device.id.clone(),
            from,
            answer,
        });
        Some((request, answered))
    }

    pub fn requests(&self) -> Vec<PairRequest> {
        let state = self.0.lock().unwrap();
        state.waiting.iter().map(|w| w.request.clone()).collect()
    }

    /// The user's answer. False if the request is gone.
    pub fn answer(&self, request_id: &str, is_allowed: bool) -> bool {
        let mut state = self.0.lock().unwrap();
        let Some(at) = state
            .waiting
            .iter()
            .position(|w| w.request.id == request_id)
        else {
            return false;
        };
        let waiting = state.waiting.remove(at);
        if is_allowed {
            // Someone the user knows.
            state.asked.remove(&waiting.from);
        }
        waiting.answer.send(is_allowed).is_ok()
    }

    /// The phone left, or nobody answered in time.
    pub fn withdraw(&self, request_id: &str) {
        let mut state = self.0.lock().unwrap();
        state.waiting.retain(|w| w.request.id != request_id);
    }
}

/// On one line and not too long, whatever it sent.
fn name(device: &Device) -> String {
    let words = device
        .name
        .split(|c: char| c.is_whitespace() || c.is_control());
    let line = words
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    match line.chars().take(NAME_CHARS).collect::<String>() {
        name if name.is_empty() => "Unnamed phone".into(),
        name => name,
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hash(secret: &str) -> String {
    hex(&Sha256::digest(secret.as_bytes()))
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(hex(&bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ai_leash_protocol::remote::{Device, Offer};

    fn temp_db() -> Db {
        Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        )
    }

    fn device(id: &str) -> Device {
        Device {
            id: id.into(),
            name: "Pixel".into(),
            version: None,
        }
    }

    fn hello(token: Option<&str>, pair: bool) -> Hello {
        Hello {
            offer: Offer::ours(),
            device: device("p1"),
            token: token.map(Into::into),
            pair,
        }
    }

    fn reason(result: Result<Admission, Refusal>) -> RefusedReason {
        result.unwrap_err().reason
    }

    const LAN: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 168, 1, 30));

    #[test]
    fn an_allowed_phone_comes_back_with_its_token_until_removed() {
        let db = temp_db();
        assert_eq!(
            admit(&db, &hello(None, true), "pc", true),
            Ok(Admission::Asks)
        );
        let token = pair(&db, &device("p1")).unwrap();
        assert_eq!(
            admit(&db, &hello(Some(&token), false), "pc", true),
            Ok(Admission::Known)
        );

        db::delete_phone(&db, &phone_id(&device("p1"))).unwrap();
        // By itself it's turned away; only its user can have it ask again.
        assert_eq!(
            reason(admit(&db, &hello(Some(&token), false), "pc", true)),
            RefusedReason::NotPaired
        );
        assert_eq!(
            admit(&db, &hello(Some(&token), true), "pc", true),
            Ok(Admission::Asks)
        );
    }

    /// It lost its token, or knows this computer by another address.
    #[test]
    fn a_phone_that_is_still_paired_gets_a_new_token_without_asking() {
        let db = temp_db();
        let old = pair(&db, &device("p1")).unwrap();
        let mut asking = hello(None, true);
        asking.device.name = "Pixel 10".into();
        let Ok(Admission::Renewed(new)) = admit(&db, &asking, "pc", true) else {
            panic!("it had to ask");
        };
        let phones = db::list_phones(&db);
        assert_eq!((phones.len(), phones[0].name.as_str()), (1, "Pixel 10"));
        // What Settings gets isn't what lets a phone in.
        assert_ne!(phones[0].id, "p1");
        assert_eq!(
            reason(admit(&db, &hello(Some(&old), false), "pc", true)),
            RefusedReason::NotPaired
        );
        assert_eq!(
            admit(&db, &hello(Some(&new), false), "pc", true),
            Ok(Admission::Known)
        );

        // Not by itself, not another phone, and not one that says the hash.
        assert_eq!(
            reason(admit(&db, &hello(None, false), "pc", true)),
            RefusedReason::NotPaired
        );
        for other in ["p2", &phones[0].id] {
            asking.device.id = other.into();
            assert_eq!(admit(&db, &asking, "pc", true), Ok(Admission::Asks));
        }

        // Once the user removed it, it's a stranger.
        db::delete_phone(&db, &phones[0].id).unwrap();
        assert_eq!(
            admit(&db, &hello(None, true), "pc", true),
            Ok(Admission::Asks)
        );
    }

    /// What was said unencrypted, anyone may have heard.
    #[test]
    fn a_phone_that_comes_encrypted_leaves_its_old_id_and_token_behind() {
        let db = temp_db();
        let old = pair(&db, &device("p1")).unwrap();
        assert_eq!(
            admit(&db, &hello(Some(&old), false), "pc", false),
            Ok(Admission::Known)
        );

        let encrypted = |token: &str| {
            let mut hello = hello(Some(token), false);
            hello.device.id = "p1 encrypted".into();
            admit(&db, &hello, "pc", true)
        };
        let Ok(Admission::Renewed(new)) = encrypted(&old) else {
            panic!("it kept its token");
        };
        assert_eq!(encrypted(&new), Ok(Admission::Known));
        assert_eq!(db::list_phones(&db).len(), 1);

        for is_encrypted in [false, true] {
            let overheard = hello(Some(&old), false);
            assert_eq!(
                reason(admit(&db, &overheard, "pc", is_encrypted)),
                RefusedReason::NotPaired
            );
            assert_eq!(
                admit(&db, &hello(Some(&old), true), "pc", is_encrypted),
                Ok(Admission::Asks)
            );
        }
    }

    #[test]
    fn a_request_waits_for_one_answer() {
        let pairing = Pairing::default();
        let now = Instant::now();
        let (request, mut answer) = pairing.ask(&device("p1"), LAN, now).unwrap();
        assert_eq!(pairing.requests(), vec![request.clone()]);
        assert_eq!(request.address, "192.168.1.30");
        assert!(answer.try_recv().is_err());
        assert!(pairing.answer(&request.id, false));
        assert_eq!(answer.try_recv(), Ok(false));
        assert!(pairing.requests().is_empty());
        assert!(!pairing.answer(&request.id, true));

        // Asking again replaces the phone's own request, not another's.
        let (_, mut replaced) = pairing.ask(&device("p1"), LAN, now).unwrap();
        let (other, _other) = pairing.ask(&device("p2"), LAN, now).unwrap();
        let (again, _again) = pairing.ask(&device("p1"), LAN, now).unwrap();
        assert_eq!(pairing.requests(), vec![other.clone(), again]);
        assert_eq!(
            replaced.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
        pairing.withdraw(&other.id);
        assert_eq!(pairing.requests().len(), 1);
    }

    #[test]
    fn an_address_that_asks_too_often_is_turned_away_for_a_while() {
        let pairing = Pairing::default();
        let start = Instant::now();
        let ask = |id: &str, from, now| pairing.ask(&device(id), from, now);
        for i in 0..ASKS {
            // Another name for itself each time doesn't help.
            assert!(ask(&format!("p{i}"), LAN, start).is_some());
        }
        assert!(ask("p9", LAN, start).is_none());
        let elsewhere = IpAddr::V4(std::net::Ipv4Addr::new(192, 168, 1, 31));
        assert!(ask("p9", elsewhere, start).is_some());

        let (request, _answer) = ask("p9", LAN, start + ASKS_WITHIN).unwrap();
        // Allowing one starts its address afresh.
        for i in 1..ASKS {
            ask(&format!("p{i}"), LAN, start + ASKS_WITHIN).unwrap();
        }
        assert!(ask("p8", LAN, start + ASKS_WITHIN).is_none());
        assert!(pairing.answer(&request.id, true));
        assert!(ask("p8", LAN, start + ASKS_WITHIN).is_some());
    }

    #[test]
    fn a_name_is_one_short_line() {
        let named = |n: &str| {
            name(&Device {
                id: "p".into(),
                name: n.into(),
                version: None,
            })
        };
        assert_eq!(named(" Pixel\n\u{7}  9 "), "Pixel 9");
        assert_eq!(named(" \n"), "Unnamed phone");
        assert_eq!(named(&"é".repeat(100)).chars().count(), NAME_CHARS);
    }
}
