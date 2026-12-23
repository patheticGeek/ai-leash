//! Who may connect: a phone brings the code this computer shows (Settings >
//! Connectivity > Pair a phone), once, and gets a token of its own that it
//! says from then on.
//!
//! The code follows Android's own wireless debugging: six digits, good for
//! one phone and only while it's on screen. It's gone after
//! `TRIES` wrong ones, so it can't be guessed by trying them all.

use crate::db::{self, Db};
use ai_leash_protocol::remote::{Hello, RefusedReason, PROTOCOL};
use sha2::{Digest, Sha256};
use std::sync::Mutex;

/// RFC 8628's example for a short code typed by hand (section 5.1).
const TRIES: u32 = 5;
/// A phone names itself; its name shows in Settings.
const NAME_CHARS: usize = 60;

#[derive(Default)]
pub struct Pairing(Mutex<State>);

#[derive(Default)]
struct State {
    code: Option<Code>,
    /// The last code went because of too many wrong tries.
    is_blocked: bool,
}

struct Code {
    digits: String,
    tries_left: u32,
}

/// What Settings shows of it.
#[derive(Debug, PartialEq)]
pub struct PairingStatus {
    pub code: Option<String>,
    pub is_blocked: bool,
}

/// A phone that may stay.
#[derive(Debug, PartialEq)]
pub struct Admitted {
    pub phone_id: String,
    /// Newly paired: its token, to be told once.
    pub token: Option<String>,
}

#[derive(Debug, PartialEq)]
pub struct Refusal {
    pub reason: RefusedReason,
    pub message: String,
}

impl Pairing {
    /// Makes a new code; an older one stops working.
    pub fn start(&self) -> Result<(), String> {
        let digits = new_code()?;
        *self.0.lock().unwrap() = State {
            code: Some(Code {
                digits,
                tries_left: TRIES,
            }),
            is_blocked: false,
        };
        Ok(())
    }

    pub fn cancel(&self) {
        *self.0.lock().unwrap() = State::default();
    }

    pub fn status(&self) -> PairingStatus {
        let state = self.0.lock().unwrap();
        PairingStatus {
            code: state.code.as_ref().map(|c| c.digits.clone()),
            is_blocked: state.is_blocked,
        }
    }

    /// Whether `typed` is the code, which is used up if so.
    fn take(&self, typed: &str) -> bool {
        let mut state = self.0.lock().unwrap();
        let Some(code) = &mut state.code else {
            return false;
        };
        // Typed with a space or a dash in the middle, perhaps.
        let typed: String = typed.chars().filter(char::is_ascii_digit).collect();
        if typed == code.digits {
            *state = State::default();
            return true;
        }
        code.tries_left -= 1;
        if code.tries_left == 0 {
            *state = State {
                code: None,
                is_blocked: true,
            };
        }
        false
    }

    /// Whether the phone that said `hello` may stay. `host` is this
    /// computer's name, for what a refused one shows.
    pub fn admit(&self, db: &Db, hello: &Hello, host: &str) -> Result<Admitted, Refusal> {
        let refuse = |reason, message: String| Err(Refusal { reason, message });
        if hello.protocol != PROTOCOL {
            let older = if hello.protocol < PROTOCOL {
                "this app"
            } else {
                "AI Leash on the computer"
            };
            return refuse(
                RefusedReason::Protocol,
                format!(
                    "This app and {host} are on versions that don't work together. Update {older}."
                ),
            );
        }
        let id = &hello.device.id;
        let name: String = hello.device.name.trim().chars().take(NAME_CHARS).collect();
        if let Some(token) = &hello.token {
            if db::phone_for_token(db, id, &hash(token)).is_some() {
                db::touch_phone(db, id, &name);
                return Ok(Admitted {
                    phone_id: id.clone(),
                    token: None,
                });
            }
        }
        let typed = hello.pairing_code.as_deref().unwrap_or_default();
        if typed.is_empty() {
            return refuse(
                RefusedReason::NotPaired,
                format!(
                    "This phone isn't paired with {host}. Enter the code from its Settings > Connectivity."
                ),
            );
        }
        if id.is_empty() || !self.take(typed) {
            return refuse(
                RefusedReason::WrongCode,
                format!("That code isn't the one {host} shows. Codes work once, while they're on its screen."),
            );
        }
        let failed = |e: String| Refusal {
            reason: RefusedReason::NotPaired,
            message: format!("{host} couldn't save the pairing: {e}"),
        };
        let token = new_token().map_err(failed)?;
        db::save_phone(db, id, &name, &hash(&token)).map_err(failed)?;
        Ok(Admitted {
            phone_id: id.clone(),
            token: Some(token),
        })
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(hex(&bytes))
}

fn new_code() -> Result<String, String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    // 2^64 over a million: the modulo's bias is far below anything that matters.
    Ok(format!("{:06}", u64::from_le_bytes(bytes) % 1_000_000))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ai_leash_protocol::remote::Device;

    fn temp_db() -> Db {
        Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        )
    }

    fn hello(token: Option<&str>, code: Option<&str>) -> Hello {
        Hello {
            protocol: PROTOCOL,
            device: Device {
                id: "p1".into(),
                name: "Pixel".into(),
            },
            token: token.map(Into::into),
            pairing_code: code.map(Into::into),
        }
    }

    fn reason(result: Result<Admitted, Refusal>) -> RefusedReason {
        result.unwrap_err().reason
    }

    #[test]
    fn a_code_pairs_one_phone_and_its_token_works_from_then_on() {
        let (db, pairing) = (temp_db(), Pairing::default());
        // No code on screen: nothing pairs.
        assert_eq!(
            reason(pairing.admit(&db, &hello(None, Some("000000")), "pc")),
            RefusedReason::WrongCode
        );
        pairing.start().unwrap();
        let code = pairing.status().code.unwrap();
        assert_eq!(code.len(), 6);
        // As a person types it.
        let spaced = format!("{} {}", &code[..3], &code[3..]);
        let token = pairing
            .admit(&db, &hello(None, Some(&spaced)), "pc")
            .unwrap()
            .token
            .unwrap();
        assert_eq!(pairing.status().code, None);
        assert_eq!(
            reason(pairing.admit(&db, &hello(None, Some(&code)), "pc")),
            RefusedReason::WrongCode
        );

        let again = pairing.admit(&db, &hello(Some(&token), None), "pc");
        assert_eq!(again.unwrap().token, None);

        db::delete_phone(&db, "p1").unwrap();
        assert_eq!(
            reason(pairing.admit(&db, &hello(Some(&token), None), "pc")),
            RefusedReason::NotPaired
        );
        // A revoked phone pairs again though it still says its old token.
        pairing.start().unwrap();
        let code = pairing.status().code.unwrap();
        assert!(pairing
            .admit(&db, &hello(Some(&token), Some(&code)), "pc")
            .unwrap()
            .token
            .is_some());
    }

    #[test]
    fn a_code_is_gone_after_too_many_wrong_ones() {
        let (db, pairing) = (temp_db(), Pairing::default());
        pairing.start().unwrap();
        let code = pairing.status().code.unwrap();
        let wrong = if code == "000000" { "000001" } else { "000000" };
        for _ in 0..TRIES {
            assert!(pairing.status().code.is_some());
            assert_eq!(
                reason(pairing.admit(&db, &hello(None, Some(wrong)), "pc")),
                RefusedReason::WrongCode
            );
        }
        assert_eq!(
            pairing.status(),
            PairingStatus {
                code: None,
                is_blocked: true
            }
        );
        assert!(pairing.admit(&db, &hello(None, Some(&code)), "pc").is_err());
    }

    #[test]
    fn a_phone_on_another_protocol_is_refused_before_its_code_counts() {
        let (db, pairing) = (temp_db(), Pairing::default());
        pairing.start().unwrap();
        let mut newer = hello(None, pairing.status().code.as_deref());
        newer.protocol = PROTOCOL + 1;
        assert_eq!(
            reason(pairing.admit(&db, &newer, "pc")),
            RefusedReason::Protocol
        );
        assert!(pairing.status().code.is_some());
    }
}
