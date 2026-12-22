//! What differs between Unix and Windows when spawning processes: which
//! shell runs a command line or an interactive terminal, keeping a console
//! window from flashing up for every `git` call from the (GUI-subsystem)
//! release build, and finding `npx`-style launchers that are `.cmd` files.

use std::ffi::OsString;
use std::path::PathBuf;

/// The user's interactive shell for a terminal tab: `$SHELL` (falling back
/// to bash) on Unix; PowerShell 7 (`pwsh`) if installed, else Windows
/// PowerShell, on Windows.
pub fn interactive_shell() -> OsString {
    #[cfg(windows)]
    {
        windows_shell().into()
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("SHELL").unwrap_or_else(|| "/bin/bash".into())
    }
}

/// The program and arguments that run `line` as a shell command line:
/// `$SHELL -c line` (`sh -c` unless `user_shell`) on Unix,
/// `pwsh/powershell -NoLogo -Command line` on Windows.
pub fn shell_command(line: &str, user_shell: bool) -> (OsString, Vec<OsString>) {
    #[cfg(windows)]
    {
        let _ = user_shell;
        (
            windows_shell().into(),
            vec!["-NoLogo".into(), "-Command".into(), line.into()],
        )
    }
    #[cfg(not(windows))]
    {
        let program = if user_shell {
            interactive_shell()
        } else {
            "sh".into()
        };
        (program, vec!["-c".into(), line.into()])
    }
}

#[cfg(windows)]
fn windows_shell() -> &'static str {
    static SHELL: std::sync::OnceLock<&'static str> = std::sync::OnceLock::new();
    SHELL.get_or_init(|| {
        let path = std::env::var_os("PATH").unwrap_or_default();
        if crate::backend::builtin::find_on_path("pwsh", &path).is_some() {
            "pwsh.exe"
        } else {
            "powershell.exe"
        }
    })
}

/// `program` as a path the OS can start. On Windows a bare name is looked
/// up on `PATH` with `PATHEXT`, since `CreateProcess` only finds `.exe`s and
/// launchers such as `npx` and `copilot` are `.cmd` files. Unchanged on
/// Unix, or when it isn't found.
pub fn resolve_program(program: &std::path::Path) -> PathBuf {
    #[cfg(windows)]
    {
        if program.components().count() == 1 && program.extension().is_none() {
            let path = std::env::var_os("PATH").unwrap_or_default();
            if let Some(found) =
                crate::backend::builtin::find_on_path(&program.to_string_lossy(), &path)
            {
                return found;
            }
        }
    }
    program.to_path_buf()
}

/// Keeps a spawned console program from opening a console window of its
/// own (Windows; a no-op elsewhere).
pub trait NoWindow {
    fn no_window(&mut self) -> &mut Self;
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

impl NoWindow for std::process::Command {
    fn no_window(&mut self) -> &mut Self {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            self.creation_flags(CREATE_NO_WINDOW);
        }
        self
    }
}

impl NoWindow for tokio::process::Command {
    fn no_window(&mut self) -> &mut Self {
        #[cfg(windows)]
        self.creation_flags(CREATE_NO_WINDOW);
        self
    }
}
