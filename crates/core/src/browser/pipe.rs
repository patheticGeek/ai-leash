//! The two pipes the browser is driven through (`--remote-debugging-pipe`).
//! They're only in our hands and the browser's, so no other program can drive
//! it, and it quits by itself once our ends are gone: also when AI Leash
//! crashes.

use std::io::{self, PipeReader, PipeWriter};
use tokio::process::Command;

#[cfg(unix)]
type End = std::os::fd::OwnedFd;
#[cfg(windows)]
type End = std::os::windows::io::OwnedHandle;

pub struct Pipe {
    pub from_browser: PipeReader,
    pub to_browser: PipeWriter,
    /// The browser's ends: what it reads, and what it writes. To be dropped
    /// once it has them, or its end wouldn't be noticed.
    pub theirs: [End; 2],
}

impl Pipe {
    /// Has `command` start with the other ends.
    pub fn to(command: &mut Command) -> io::Result<Self> {
        let (their_in, to_browser) = io::pipe()?;
        let (from_browser, their_out) = io::pipe()?;
        command.arg("--remote-debugging-pipe");
        let theirs = give(command, [their_in.into(), their_out.into()])?;
        Ok(Self {
            from_browser,
            to_browser,
            theirs,
        })
    }
}

/// On Unix it looks for them at descriptors 3 and 4.
#[cfg(unix)]
fn give(command: &mut Command, ends: [End; 2]) -> io::Result<[End; 2]> {
    use std::os::fd::{AsRawFd, FromRawFd};
    // Out of the way first, or putting one in place could close the other.
    let above = |end: End| {
        // SAFETY: `end` is open, and the copy is nobody else's.
        unsafe {
            match libc::fcntl(end.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 5) {
                -1 => Err(io::Error::last_os_error()),
                copy => Ok(End::from_raw_fd(copy)),
            }
        }
    };
    let [reads, writes] = ends;
    let ends = [above(reads)?, above(writes)?];
    let places = [(ends[0].as_raw_fd(), 3), (ends[1].as_raw_fd(), 4)];
    // SAFETY: between fork and exec, and `dup2` may be called there.
    unsafe {
        command.pre_exec(move || {
            for (end, place) in places {
                if libc::dup2(end, place) == -1 {
                    return Err(io::Error::last_os_error());
                }
            }
            Ok(())
        });
    }
    Ok(ends)
}

/// On Windows it's told which handles they are, and inherits them.
#[cfg(windows)]
fn give(command: &mut Command, ends: [End; 2]) -> io::Result<[End; 2]> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT};
    let mut names = Vec::new();
    for end in &ends {
        let handle = end.as_raw_handle();
        // SAFETY: `end` is open.
        if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) } == 0 {
            return Err(io::Error::last_os_error());
        }
        // A handle has 32 significant bits, on 64-bit Windows too.
        names.push((handle as usize as u32).to_string());
    }
    command.arg(format!("--remote-debugging-io-pipes={}", names.join(",")));
    Ok(ends)
}
