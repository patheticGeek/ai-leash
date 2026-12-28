//! Starting the browser, out of sight and with a profile of its own, so it runs
//! beside the user's own and never touches it. It's a person who browses in it,
//! so sites get to see what they'd see of that browser in a window of its own.

use super::{
    cdp::{Connection, Event},
    find::Program,
    look,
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
const FLAGS: [&str; 22] = [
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
    // `navigator.webdriver` says that a program browses, and here a person does.
    "--disable-blink-features=AutomationControlled",
    // A page that asks to fill the screen is told it can't. The pointer is a
    // mouse, which the browser would look for on a display: Chromium's
    // `HOVER_TYPE_HOVER` and `POINTER_TYPE_FINE` (`pointer_device.h`).
    "--blink-settings=fullscreenSupported=false,primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
];

/// How the browser is kept from showing anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Way {
    /// It has no display, and is otherwise as it always is. Linux only. How the
    /// desktop looks is among what it can't see (`look.rs`).
    NoDisplay,
    /// Chromium's headless mode. It calls itself "HeadlessChrome", which many
    /// sites turn away, so it has to be told its usual name (`Identity`).
    Headless,
}

impl Way {
    pub const HERE: Self = if cfg!(any(windows, target_os = "macos")) {
        Self::Headless
    } else {
        Self::NoDisplay
    };

    fn set_up(self, command: &mut Command) {
        match self {
            Self::NoDisplay => command
                // What `--headless` draws on, too: memory.
                .arg("--ozone-platform=headless")
                // Without a display it wouldn't find the GPU by itself.
                .arg("--use-angle=gl-egl")
                // `print()` would wait for a preview that nobody sees.
                .arg("--disable-print-preview")
                // Nor can the system show something for it, such as a print
                // dialog, which it's asked for over the session bus.
                .env_remove("DISPLAY")
                .env_remove("WAYLAND_DISPLAY")
                .env("DBUS_SESSION_BUS_ADDRESS", "disabled:"),
            // The GPU: it may draw in software otherwise.
            Self::Headless => command.args(["--headless=new", "--enable-gpu"]),
        };
    }
}

/// What headless Chromium has to be told to give its usual name.
#[derive(Clone)]
pub struct Identity {
    user_agent: String,
    /// For `Emulation.setUserAgentOverride`: the flag alone would leave the
    /// client hints (`Sec-CH-UA`) empty.
    pub params: Value,
}

impl Identity {
    /// Asks the browser itself.
    async fn of(connection: &Connection) -> Result<Self, String> {
        // Pages only get the client hints on a secure page. This is its own.
        const PAGE: &str = "chrome://version/";
        const READ: &str = "navigator.userAgentData?.getHighEntropyValues([
            'architecture', 'bitness', 'formFactors', 'fullVersionList', 'model',
            'platformVersion', 'uaFullVersion', 'wow64',
        ])";
        let version = connection
            .call(None, "Browser.getVersion", json!({}))
            .await?;
        let user_agent = version["userAgent"].as_str().unwrap_or_default();
        let user_agent = user_agent.replace("HeadlessChrome", "Chrome");
        let page = json!({ "url": PAGE });
        let page = connection.call(None, "Target.createTarget", page).await?;
        let page = json!({ "targetId": page["targetId"], "flatten": true });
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
        let mut params = json!({ "userAgent": user_agent, "userAgentMetadata": hints });
        let full = params["userAgentMetadata"]["uaFullVersion"].take();
        params["userAgentMetadata"]["fullVersion"] = full;
        Ok(Self { user_agent, params })
    }
}

/// A running browser.
pub struct Process {
    child: Child,
}

pub struct Launched {
    pub process: Process,
    pub connection: Connection,
    pub events: mpsc::UnboundedReceiver<Event>,
    /// What each of its pages has to be told.
    pub identity: Option<Identity>,
    /// Chrome's, as it's in the user agent: "158.0.0.0".
    pub version: String,
}

/// `display` is the user's screen. Pictures are only as sharp as the browser was
/// started for: a page's own setting doesn't change them. `is_dark`: what sites
/// are told the user prefers, until `look::change_scheme`.
pub async fn launch(
    program: &Program,
    profile: &Path,
    way: Way,
    display: Option<Display>,
    is_dark: bool,
) -> Result<Launched, String> {
    let failed = |e: String| format!("{} didn't start: {e}", program.name);
    std::fs::create_dir_all(profile).map_err(|e| failed(e.to_string()))?;
    let launched = start(program, profile, way, display, is_dark, None);
    let launched = launched.await.map_err(failed)?;
    if way == Way::NoDisplay {
        return Ok(launched);
    }
    // Some of its requests are nobody's page's, such as for a service worker,
    // so the name must be there from the start.
    let identity = timeout(START_TIMEOUT, Identity::of(&launched.connection));
    let identity = identity.await.unwrap_or_else(|_| Err(TOO_LONG.into()));
    let identity = identity.map_err(failed)?;
    launched.process.close(&launched.connection).await;
    let launched = start(program, profile, way, display, is_dark, Some(&identity));
    Ok(Launched {
        identity: Some(identity.clone()),
        ..launched.await.map_err(failed)?
    })
}

pub const TOO_LONG: &str = "it took too long";

async fn start(
    program: &Program,
    profile: &Path,
    way: Way,
    display: Option<Display>,
    is_dark: bool,
    identity: Option<&Identity>,
) -> Result<Launched, String> {
    // The pages that were open last time, which Brave opens again beside the
    // first new one, where nobody sees them. No cookies or storage.
    let _ = std::fs::remove_dir_all(profile.join("Default/Sessions"));
    look::forget_scheme(profile);
    let mut command = Command::new(&program.path);
    command
        .args(FLAGS)
        .arg(format!("--user-data-dir={}", profile.display()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .no_window();
    way.set_up(&mut command);
    if let Some(display) = display {
        command.args(screen_flags(display));
    }
    if is_dark {
        // Not what it says: it's the scheme sites are told, and leaves a page
        // that has no dark one as it is.
        command.arg("--force-dark-mode");
    }
    if let Some(identity) = identity {
        command.arg(format!("--user-agent={}", identity.user_agent));
    }
    let pipe = Pipe::to(&mut command).map_err(|e| e.to_string())?;
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    drop(pipe.theirs);
    let (connection, events) = Connection::over(pipe.from_browser, pipe.to_browser);
    // Read to the end: with nobody reading, it would block one day.
    let said = tokio::spawn(last_line(child.stderr.take()));
    let answer = async {
        let version = connection.call(None, "Browser.getVersion", json!({}));
        match version.await {
            Ok(version) => Ok(chrome_version(&version)),
            Err(_) => Err(said.await.ok().flatten().unwrap_or("it quit".into())),
        }
    };
    let answer = timeout(START_TIMEOUT, answer).await;
    let version = answer.unwrap_or_else(|_| Err(TOO_LONG.into()))?;
    Ok(Launched {
        process: Process { child },
        connection,
        events,
        identity: None,
        version,
    })
}

fn chrome_version(version: &Value) -> String {
    let user_agent = version["userAgent"].as_str().unwrap_or_default();
    let version = user_agent.split_once("Chrome/").map(|(_, rest)| rest);
    let version = version.and_then(|rest| rest.split(' ').next());
    version.unwrap_or_default().to_string()
}

/// Without these, it would have a screen of its own making (of one pixel, with
/// no display), which no browser with a window has.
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
