//! Which browser runs the Browser tab's pages: one of the Chromium family
//! that's already on this computer. Nothing is ever downloaded.

use crate::backend::builtin::find_on_path;
use serde::Serialize;
use std::{
    env,
    path::{Path, PathBuf},
};

/// A browser AI Leash can drive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Program {
    /// For people: "Brave".
    pub name: String,
    pub path: PathBuf,
}

impl Program {
    fn at(path: PathBuf) -> Self {
        let name = name_of(&path);
        Program { name, path }
    }

    /// Its part of the profile folder. One browser can't read what another
    /// has encrypted, nor an older version what a newer one wrote.
    pub fn profile_name(&self) -> String {
        self.name.to_lowercase().replace(' ', "-")
    }
}

/// The one the user chose (Settings > Browser), or the first one found. A
/// choice that isn't there finds nothing, rather than quietly another browser.
pub fn find(chosen: &str) -> Option<Program> {
    let chosen = chosen.trim();
    if !chosen.is_empty() {
        return at(chosen).map(Program::at);
    }
    installed().map(Program::at)
}

/// A path as typed: the browser's file, its macOS app, or a name on `PATH`.
fn at(chosen: &str) -> Option<PathBuf> {
    let path = match chosen.strip_prefix("~/") {
        Some(rest) => dirs::home_dir()?.join(rest),
        None => PathBuf::from(chosen),
    };
    if !path.is_absolute() {
        let is_name = path.components().count() == 1;
        return is_name.then(|| find_on_path(chosen, &env::var_os("PATH")?))?;
    }
    let file = match path.extension() {
        Some(ext) if ext == "app" => path.join("Contents/MacOS").join(path.file_stem()?),
        _ => path,
    };
    is_program(&file).then_some(file)
}

#[cfg(unix)]
fn is_program(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_program(path: &Path) -> bool {
    path.is_file()
}

fn name_of(path: &Path) -> String {
    let file = path.file_stem().unwrap_or_default().to_string_lossy();
    let lower = file.to_lowercase();
    // "msedge" before "chrome", and Chromium is no Chrome.
    let known = [
        ("edge", "Microsoft Edge"),
        ("brave", "Brave"),
        ("chromium", "Chromium"),
        ("chrome", "Google Chrome"),
    ];
    known
        .iter()
        .find(|(part, _)| lower.contains(part))
        .map_or_else(|| file.to_string(), |(_, name)| name.to_string())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn installed() -> Option<PathBuf> {
    on_path(&env::var_os("PATH")?)
}

/// The names Linux packages give them, in this order.
#[cfg(not(any(windows, target_os = "macos")))]
fn on_path(path: &std::ffi::OsStr) -> Option<PathBuf> {
    const NAMES: [&str; 8] = [
        "google-chrome-stable",
        "google-chrome",
        "chromium",
        "chromium-browser",
        "brave",
        "brave-browser",
        "microsoft-edge-stable",
        "microsoft-edge",
    ];
    NAMES.iter().find_map(|name| find_on_path(name, path))
}

#[cfg(target_os = "macos")]
fn installed() -> Option<PathBuf> {
    let mut folders = vec![PathBuf::from("/Applications")];
    folders.extend(dirs::home_dir().map(|home| home.join("Applications")));
    in_applications(&folders)
}

/// Every app in the first folder comes before the second folder's.
#[cfg(any(target_os = "macos", test))]
fn in_applications(folders: &[PathBuf]) -> Option<PathBuf> {
    const APPS: [&str; 4] = [
        "Google Chrome",
        "Chromium",
        "Brave Browser",
        "Microsoft Edge",
    ];
    folders
        .iter()
        .flat_map(|dir| APPS.map(|app| dir.join(format!("{app}.app/Contents/MacOS/{app}"))))
        .find(|file| is_program(file))
}

#[cfg(windows)]
fn installed() -> Option<PathBuf> {
    let folders: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"]
        .iter()
        .filter_map(|name| env::var_os(name).map(PathBuf::from))
        .collect();
    in_program_files(&folders).or_else(registered)
}

#[cfg(any(windows, test))]
fn in_program_files(folders: &[PathBuf]) -> Option<PathBuf> {
    const FILES: [&str; 4] = [
        "Google/Chrome/Application/chrome.exe",
        "Chromium/Application/chrome.exe",
        "BraveSoftware/Brave-Browser/Application/brave.exe",
        "Microsoft/Edge/Application/msedge.exe",
    ];
    FILES
        .iter()
        .flat_map(|file| folders.iter().map(move |dir| dir.join(file)))
        .find(|file| is_program(file))
}

/// Where Windows notes programs installed elsewhere, for this user first.
#[cfg(windows)]
fn registered() -> Option<PathBuf> {
    use windows_registry::{CURRENT_USER, LOCAL_MACHINE};
    ["chrome.exe", "brave.exe", "msedge.exe"]
        .iter()
        .flat_map(|exe| [(CURRENT_USER, exe), (LOCAL_MACHINE, exe)])
        .find_map(|(root, exe)| {
            let key = format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}");
            // The key's own value, which some installers quote.
            let path = root.open(key).ok()?.get_string("").ok()?;
            let path = PathBuf::from(path.trim_matches('"'));
            is_program(&path).then_some(path)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn program(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn on_linux_the_first_name_on_the_path_wins() {
        let dir = tempfile::tempdir().unwrap();
        let (one, two) = (dir.path().join("one"), dir.path().join("two"));
        let path = env::join_paths([&one, &two]).unwrap();
        assert_eq!(on_path(&path), None);
        program(&one.join("brave"));
        assert_eq!(on_path(&path), Some(one.join("brave")));
        // By name first, then by folder.
        program(&two.join("chromium"));
        assert_eq!(on_path(&path), Some(two.join("chromium")));
    }

    #[test]
    fn on_macos_its_the_file_inside_the_app() {
        let dir = tempfile::tempdir().unwrap();
        let folders = [dir.path().join("Applications"), dir.path().join("home")];
        assert_eq!(in_applications(&folders), None);
        let edge = folders[1].join("Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
        program(&edge);
        assert_eq!(in_applications(&folders), Some(edge));
        let brave = folders[0].join("Brave Browser.app/Contents/MacOS/Brave Browser");
        program(&brave);
        assert_eq!(in_applications(&folders), Some(brave.clone()));
        // Chosen by hand, the app is enough.
        let app = folders[0].join("Brave Browser.app");
        let found = find(app.to_str().unwrap()).unwrap();
        assert_eq!((found.name.as_str(), found.path), ("Brave", brave));
    }

    #[test]
    fn on_windows_any_of_the_install_folders_will_do() {
        let dir = tempfile::tempdir().unwrap();
        let folders = [dir.path().join("Program Files"), dir.path().join("Local")];
        assert_eq!(in_program_files(&folders), None);
        let edge = folders[0].join("Microsoft/Edge/Application/msedge.exe");
        program(&edge);
        assert_eq!(in_program_files(&folders), Some(edge));
        // Chrome in the user's own folder, before the Edge that's always there.
        let chrome = folders[1].join("Google/Chrome/Application/chrome.exe");
        program(&chrome);
        assert_eq!(in_program_files(&folders), Some(chrome));
    }

    #[test]
    fn a_choice_that_isnt_there_finds_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("my-browser");
        assert_eq!(find(file.to_str().unwrap()), None);
        assert_eq!(find(dir.path().to_str().unwrap()), None);
        assert_eq!(find("no-such-browser-on-the-path"), None);
        assert_eq!(find("some/where"), None);
        program(&file);
        let found = find(&format!(" {} ", file.display())).unwrap();
        assert_eq!((found.name.as_str(), &found.path), ("my-browser", &file));
    }

    #[test]
    fn browsers_are_named_as_people_know_them() {
        for (path, name, profile) in [
            (
                "/usr/bin/google-chrome-stable",
                "Google Chrome",
                "google-chrome",
            ),
            ("/usr/bin/chromium-browser", "Chromium", "chromium"),
            ("/usr/bin/brave", "Brave", "brave"),
            ("/opt/msedge.exe", "Microsoft Edge", "microsoft-edge"),
            ("/opt/vivaldi", "vivaldi", "vivaldi"),
        ] {
            let program = Program::at(path.into());
            assert_eq!(program.name, name);
            assert_eq!(program.profile_name(), profile);
        }
    }
}
