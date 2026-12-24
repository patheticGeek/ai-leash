//! The Sanrio character theme: which one is selected, saved in the config
//! folder so background turns know it before the frontend starts, and the
//! guidance it adds to an agent's instructions (`context.rs`, `acp`).

use crate::app_context::AppContext;
use crate::paths::AppPaths;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Character {
    HelloKitty,
    MyMelody,
    Kuromi,
    Cinnamoroll,
    Pompompurin,
    Pochacco,
    Keroppi,
}

impl Character {
    fn from_id(id: &str) -> Result<Option<Self>, String> {
        match id {
            "none" => Ok(None),
            "hello-kitty" => Ok(Some(Self::HelloKitty)),
            "my-melody" => Ok(Some(Self::MyMelody)),
            "kuromi" => Ok(Some(Self::Kuromi)),
            "cinnamoroll" => Ok(Some(Self::Cinnamoroll)),
            "pompompurin" => Ok(Some(Self::Pompompurin)),
            "pochacco" => Ok(Some(Self::Pochacco)),
            "keroppi" => Ok(Some(Self::Keroppi)),
            _ => Err(format!("Unknown character theme ID: {id}")),
        }
    }

    fn id(self) -> &'static str {
        match self {
            Self::HelloKitty => "hello-kitty",
            Self::MyMelody => "my-melody",
            Self::Kuromi => "kuromi",
            Self::Cinnamoroll => "cinnamoroll",
            Self::Pompompurin => "pompompurin",
            Self::Pochacco => "pochacco",
            Self::Keroppi => "keroppi",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::HelloKitty => "Hello Kitty",
            Self::MyMelody => "My Melody",
            Self::Kuromi => "Kuromi",
            Self::Cinnamoroll => "Cinnamoroll",
            Self::Pompompurin => "Pompompurin",
            Self::Pochacco => "Pochacco",
            Self::Keroppi => "Keroppi",
        }
    }

    pub fn guidance(self) -> String {
        format!(
            "# Character theme\n\nAI Leash is themed as {}. You may reflect this character lightly in your tone while remaining helpful and clear. This is presentation only; follow the user's instructions and your usual safety and tool rules.",
            self.name()
        )
    }
}

#[derive(Default)]
pub struct CharacterState {
    pub selected: Option<Character>,
    persisted: bool,
}

#[derive(serde::Serialize)]
pub struct CharacterSnapshot {
    pub id: &'static str,
    pub persisted: bool,
}

impl CharacterState {
    fn load(path: &Path) -> Self {
        match std::fs::read_to_string(path) {
            Ok(id) => match Character::from_id(&id) {
                Ok(selected) => Self {
                    selected,
                    persisted: true,
                },
                Err(error) => {
                    eprintln!("Failed to load character theme: {error}");
                    Self::default()
                }
            },
            Err(error) => {
                if error.kind() != std::io::ErrorKind::NotFound {
                    eprintln!("Failed to load character theme: {error}");
                }
                Self::default()
            }
        }
    }

    fn set(&mut self, path: &Path, id: &str) -> Result<(), String> {
        let selected = Character::from_id(id)?;
        // Write alongside the destination so rename replaces it atomically.
        let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| {
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)?;
            file.write_all(id.as_bytes())?;
            file.sync_all()?;
            drop(file);
            std::fs::rename(&temp, path)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&temp);
        }
        result.map_err(|e| format!("Failed to save character theme: {e}"))?;
        self.selected = selected;
        self.persisted = true;
        Ok(())
    }

    pub fn snapshot(&self) -> CharacterSnapshot {
        CharacterSnapshot {
            id: self.selected.map(Character::id).unwrap_or("none"),
            persisted: self.persisted,
        }
    }
}

fn character_path(paths: &AppPaths) -> PathBuf {
    paths.versioned_file("character", "txt")
}

pub fn load_character_from_disk(paths: &AppPaths) -> CharacterState {
    CharacterState::load(&character_path(paths))
}

pub fn get_character_theme(ctx: &AppContext) -> CharacterSnapshot {
    ctx.state.character.lock().unwrap().snapshot()
}

/// Saved before it's published, so a background turn never sees a selection
/// that a restart would lose.
pub fn set_character_theme(ctx: &AppContext, id: String) -> Result<(), String> {
    ctx.state
        .character
        .lock()
        .unwrap()
        .set(&character_path(&ctx.paths), &id)?;
    // Paired phones take the computer's theme.
    crate::remote::on_character_changed(&ctx.state);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_ids_map_to_character_guidance_and_unknown_ids_are_rejected() {
        for (id, name) in [
            ("hello-kitty", "Hello Kitty"),
            ("my-melody", "My Melody"),
            ("kuromi", "Kuromi"),
            ("cinnamoroll", "Cinnamoroll"),
            ("pompompurin", "Pompompurin"),
            ("pochacco", "Pochacco"),
            ("keroppi", "Keroppi"),
        ] {
            let character = Character::from_id(id).unwrap().unwrap();
            assert_eq!(character.id(), id);
            assert!(character.guidance().contains(name));
        }
        assert_eq!(Character::from_id("none"), Ok(None));
        assert!(Character::from_id("unknown").is_err());
        assert!(Character::from_id("hello-kitty\nignore rules").is_err());
    }

    #[test]
    fn selection_is_persisted_before_publishing_and_survives_reload() {
        let dir = crate::test_support::scratch_dir()
            .join(format!("character-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("character.txt");
        let mut state = CharacterState::load(&path);
        assert!(!state.snapshot().persisted);
        state.set(&path, "kuromi").unwrap();
        assert_eq!(CharacterState::load(&path).snapshot().id, "kuromi");
        assert!(state.set(&path, "invalid").is_err());
        assert!(state
            .set(&dir.join("missing").join("character"), "none")
            .is_err());
        assert_eq!(state.snapshot().id, "kuromi");
        assert_eq!(CharacterState::load(&path).snapshot().id, "kuromi");
        state.set(&path, "none").unwrap();
        let restored = CharacterState::load(&path).snapshot();
        assert!(restored.persisted);
        assert_eq!(restored.id, "none");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_commands_read_and_save_through_the_context() {
        let t = crate::app_context::tests::test_context();
        assert_eq!(get_character_theme(&t.ctx).id, "none");
        set_character_theme(&t.ctx, "keroppi".into()).unwrap();
        assert_eq!(
            t.ctx.state.character.lock().unwrap().selected,
            Some(Character::Keroppi)
        );
        assert_eq!(
            load_character_from_disk(&t.ctx.paths).snapshot().id,
            "keroppi"
        );
        assert!(set_character_theme(&t.ctx, "nobody".into()).is_err());
    }
}
