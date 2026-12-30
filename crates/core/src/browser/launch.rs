//! Starting the browser, out of sight and with a profile of its own, so it runs
//! beside the user's own and never touches it. It's a person who browses in it,
//! so sites get to see what they'd see of that browser in a window of its own.

use super::{
    cdp::{Connection, Event},
    close_target,
    find::Program,
    pipe::Pipe,
    Display, ASK_AGAIN,
};
use crate::platform::NoWindow;
use serde_json::{json, Value};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, ChildStderr, Command},
    sync::mpsc,
    time::timeout,
};

/// How long it may take to start: Puppeteer's `launch` default (30 s).
pub const START_TIMEOUT: Duration = Duration::from_secs(30);
/// How long it may take to save its data and quit before it's killed:
/// Puppeteer's `Browser.close` wait (5 s).
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);

/// Playwright 1.63's `chromiumSwitches.ts`, without what only suits tests.
const FLAGS: [&str; 23] = [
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
    // Its page about a server that doesn't answer would load it again by
    // itself, taking the reason off the tab, and commits nothing new when that
    // fails too.
    "--disable-auto-reload",
    // Edge starting itself anew would lose us.
    "--edge-skip-compat-layer-relaunch",
    // An `http://` that was typed stays one; a request held for the allow list
    // may be redirected; no offers to translate.
    "--disable-features=HttpsUpgrades,BlockOriginHeaderModificationOnRedirect,Translate,MediaRouter,OptimizationHints",
    // `navigator.webdriver` says that a program browses, and here a person does.
    "--disable-blink-features=AutomationControlled",
    // A page that asks to fill the screen is told it can't. The pointer is a
    // mouse, which the browser would look for on a display: Chromium's
    // `HOVER_TYPE_HOVER` and `POINTER_TYPE_FINE` (`pointer_device.h`).
    "--blink-settings=fullscreenSupported=false,primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
];

/// Chromium's headless mode, which shows nothing: no window, dialog or print
/// preview. It calls itself "HeadlessChrome", which many sites turn away, so it's
/// given its usual name (`identity_of`).
const HEADLESS: &[&str] = &[
    "--headless=new",
    // `print()` does nothing here. With a preview to wait for, the page would
    // never hear that it's over (`afterprint`).
    "--disable-print-preview",
    // It may draw in software otherwise.
    "--enable-gpu",
    // Where it finds the GPU without a display. The other systems' own choice is
    // right there.
    #[cfg(target_os = "linux")]
    "--use-angle=gl-egl",
];

/// What its pages have to be told for the browser to go by its usual name, for
/// `Emulation.setUserAgentOverride`.
async fn identity_of(connection: &Connection, user_agent: &str) -> Result<Value, String> {
    // Pages only get the client hints on a secure page. This is its own.
    const PAGE: &str = "chrome://version/";
    const READ: &str = "navigator.userAgentData?.getHighEntropyValues([
        'architecture', 'bitness', 'formFactors', 'fullVersionList', 'model',
        'platformVersion', 'uaFullVersion', 'wow64',
    ])";
    let page = json!({ "url": PAGE });
    let page = connection.call(None, "Target.createTarget", page).await?;
    let target = page["targetId"].as_str().unwrap_or_default();
    let page = json!({ "targetId": target, "flatten": true });
    let page = connection.call(None, "Target.attachToTarget", page).await?;
    let read = json!({ "expression": READ, "awaitPromise": true, "returnByValue": true });
    let hints = loop {
        // Nothing, or an error, until the page is there.
        let session = page["sessionId"].as_str();
        let answer = connection.call(session, "Runtime.evaluate", read.clone());
        match answer.await {
            Ok(mut answer) if answer["result"]["value"].is_object() => {
                break answer["result"]["value"].take();
            }
            Err(e) if connection.is_gone() => return Err(e),
            _ => tokio::time::sleep(ASK_AGAIN).await,
        }
    };
    close_target(connection, target);
    let usual = user_agent.replace("HeadlessChrome", "Chrome");
    let mut identity = json!({ "userAgent": usual, "userAgentMetadata": hints });
    // The same thing, by the name this side has for it.
    let full = identity["userAgentMetadata"]["uaFullVersion"].take();
    identity["userAgentMetadata"]["fullVersion"] = full;
    Ok(identity)
}

/// A running browser.
pub struct Process {
    child: Child,
}

pub struct Launched {
    pub process: Process,
    pub connection: Connection,
    pub events: mpsc::UnboundedReceiver<Event>,
    /// What its pages have to be told (`identity_of`).
    pub identity: Value,
    /// Chrome's, as it's in the user agent: "158.0.0.0".
    pub version: String,
}

/// `display` is the user's screen. Pictures are only as sharp as the browser was
/// started for: a page's own setting doesn't change them.
pub async fn launch(
    program: &Program,
    profile: &Path,
    display: Option<Display>,
) -> Result<Launched, String> {
    let failed = |e: String| format!("{} didn't start: {e}", program.name);
    std::fs::create_dir_all(profile).map_err(|e| failed(e.to_string()))?;
    let launched = start(program, profile, display);
    launched.await.map_err(failed)
}

pub const TOO_LONG: &str = "it took too long";

async fn start(
    program: &Program,
    profile: &Path,
    display: Option<Display>,
) -> Result<Launched, String> {
    // The pages that were open last time, which Brave opens again beside the
    // first new one, where nobody sees them. No cookies or storage.
    let _ = std::fs::remove_dir_all(profile.join("Default/Sessions"));
    let mut command = Command::new(&program.path);
    command
        .args(FLAGS)
        .args(HEADLESS)
        .arg(format!("--user-data-dir={}", profile.display()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        // On Linux nothing can show for it by any other way either, such as a
        // dialog it asks the desktop for over the session bus.
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .env("DBUS_SESSION_BUS_ADDRESS", "disabled:")
        .kill_on_drop(true)
        .no_window();
    if let Some(display) = display {
        command.args(screen_flags(display));
    }
    let pipe = Pipe::to(&mut command).map_err(|e| e.to_string())?;
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    drop(pipe.theirs);
    let (connection, events) = Connection::over(pipe.from_browser, pipe.to_browser);
    // Read to the end: with nobody reading, it would block one day.
    let said = tokio::spawn(last_line(child.stderr.take()));
    let answer = async {
        let version = connection.call(None, "Browser.getVersion", json!({}));
        let version = match version.await {
            Ok(version) => version,
            Err(_) => return Err(said.await.ok().flatten().unwrap_or("it quit".into())),
        };
        let user_agent = version["userAgent"].as_str().unwrap_or_default();
        let identity = identity_of(&connection, user_agent).await?;
        Ok((chrome_version(user_agent), identity))
    };
    let answer = timeout(START_TIMEOUT, answer).await;
    let (version, identity) = answer.unwrap_or_else(|_| Err(TOO_LONG.into()))?;
    Ok(Launched {
        process: Process { child },
        connection,
        events,
        identity,
        version,
    })
}

fn chrome_version(user_agent: &str) -> String {
    let version = user_agent.split_once("Chrome/").map(|(_, rest)| rest);
    let version = version.and_then(|rest| rest.split(' ').next());
    version.unwrap_or_default().to_string()
}

/// Without these, it would have a screen of its own making (800 by 600), which
/// no browser with a window has.
fn screen_flags(Display { screen, scale }: Display) -> [String; 2] {
    let pixels = |length: u32| (f64::from(length) * scale).round();
    let (width, height) = (pixels(screen.width), pixels(screen.height));
    [
        format!("--force-device-scale-factor={scale}"),
        format!("--screen-info={{{width}x{height} devicePixelRatio={scale}}}"),
    ]
}

/// The last thing it said before it quit.
async fn last_line(stderr: Option<ChildStderr>) -> Option<String> {
    let mut lines = BufReader::new(stderr?).lines();
    let mut last = None;
    while let Ok(Some(line)) = lines.next_line().await {
        if !line.trim().is_empty() {
            last = Some(line);
        }
    }
    last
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

    #[cfg(test)]
    pub async fn ended(&mut self) {
        self.child.wait().await.unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::browser::Screen;

    #[test]
    fn the_screen_is_the_users_in_its_own_pixels() {
        let display = Display {
            scale: 1.5,
            screen: Screen {
                width: 1707,
                height: 960,
            },
        };
        let expected = [
            "--force-device-scale-factor=1.5",
            "--screen-info={2561x1440 devicePixelRatio=1.5}",
        ];
        assert_eq!(screen_flags(display), expected);
    }
}
