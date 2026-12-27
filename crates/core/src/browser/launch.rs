//! Starting the browser, headless and with a profile of its own, so it runs
//! beside the user's own and never touches it.

use super::{cdp::Connection, find::Program};
use crate::platform::NoWindow;
use serde_json::json;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, ChildStderr, Command},
    time::timeout,
};

/// How long it may take to start: Puppeteer's `launch` default (30 s).
const START_TIMEOUT: Duration = Duration::from_secs(30);
/// How long it may take to save its data and quit before it's killed:
/// Puppeteer's `Browser.close` wait (5 s).
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);

/// Playwright 1.63's `chromiumSwitches.ts`, without what only suits tests.
const FLAGS: [&str; 23] = [
    "--headless=new",
    // Any free port, on 127.0.0.1 only. A page can't talk to it: the browser
    // turns away a WebSocket that comes from one.
    "--remote-debugging-port=0",
    "--no-startup-window",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-component-extensions-with-background-pages",
    "--disable-sync",
    "--disable-search-engine-choice-screen",
    // Nothing of the browser's own goes out: updates, statistics, crashes.
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-breakpad",
    "--metrics-recording-only",
    // A hidden tab's page runs on.
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    // Going back would otherwise show a page without asking for it again, and
    // so past the allow list.
    "--disable-back-forward-cache",
    // No question from the system's keychain.
    "--password-store=basic",
    "--use-mock-keychain",
    // Edge starting itself anew would lose us.
    "--edge-skip-compat-layer-relaunch",
    // An `http://` that was typed stays one; a request held for the allow list
    // may be redirected; no offers to translate.
    "--disable-features=HttpsUpgrades,BlockOriginHeaderModificationOnRedirect,Translate,MediaRouter,OptimizationHints",
    // A page that asks to fill the screen is told it can't.
    "--blink-settings=fullscreenSupported=false",
];

/// A running browser.
pub struct Process {
    child: Child,
    /// `ws://127.0.0.1:<port>/devtools/browser/<id>`.
    pub address: String,
}

/// `scale` is the screen's pixels per CSS pixel. Pictures are only as sharp as
/// the browser was started for: a page's own setting doesn't change them.
pub async fn launch(program: &Program, profile: &Path, scale: f64) -> Result<Process, String> {
    let failed = |e: &dyn std::fmt::Display| format!("{} didn't start: {e}", program.name);
    std::fs::create_dir_all(profile).map_err(|e| failed(&e))?;
    close_leftover(profile).await;
    let mut child = Command::new(&program.path)
        .args(FLAGS)
        .arg(format!("--force-device-scale-factor={scale}"))
        .arg(format!("--user-data-dir={}", profile.display()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .no_window()
        .spawn()
        .map_err(|e| failed(&e))?;
    let stderr = child.stderr.take().ok_or_else(|| failed(&"no output"))?;
    let address = timeout(START_TIMEOUT, listening(stderr))
        .await
        .map_err(|_| failed(&"it took too long"))?
        .map_err(|said| failed(&said))?;
    Ok(Process { child, address })
}

/// The address it says it listens on, or the last thing it said before it quit.
async fn listening(stderr: ChildStderr) -> Result<String, String> {
    let mut lines = BufReader::new(stderr).lines();
    let mut last = "it quit".to_string();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Some(address) = line.strip_prefix("DevTools listening on ") {
            let address = address.trim().to_string();
            // Read to the end: with nobody reading, it would block one day.
            tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
            return Ok(address);
        }
        if !line.trim().is_empty() {
            last = line;
        }
    }
    Err(last)
}

/// Ends the browser a crashed AI Leash left running. It holds the profile, so
/// a second one would only hand over to it and quit.
async fn close_leftover(profile: &Path) {
    let note = profile.join("DevToolsActivePort");
    let Ok(text) = std::fs::read_to_string(&note) else {
        return;
    };
    let _ = std::fs::remove_file(&note);
    let Some((port, path)) = text.trim().split_once('\n') else {
        return;
    };
    let address = format!("ws://127.0.0.1:{port}{path}");
    let _ = timeout(CLOSE_TIMEOUT, async {
        // The id in the path is that browser's own, so it's no one else's.
        let (connection, mut events) = Connection::open(&address).await?;
        connection.post(None, "Browser.close", json!({}));
        while events.recv().await.is_some() {}
        Ok::<_, String>(())
    })
    .await;
}

impl Process {
    /// Lets it save what it has (cookies are written with a delay) and quit.
    pub async fn close(mut self, connection: &Connection) {
        connection.post(None, "Browser.close", json!({}));
        if timeout(CLOSE_TIMEOUT, self.child.wait()).await.is_err() {
            let _ = self.child.kill().await;
        }
    }

    /// Ends it as a crash would.
    #[cfg(test)]
    pub fn crash(&mut self) {
        self.child.start_kill().unwrap();
    }
}
