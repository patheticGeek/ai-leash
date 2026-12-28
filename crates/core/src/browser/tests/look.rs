//! Pages have the look the user gave their computer, in a real browser.

use super::*;

pub(super) fn page(path: &str, port: &str) -> Option<String> {
    const SEEN: &str = "const is = (query) => matchMedia(query).matches;
        const seen = () => [is('(prefers-color-scheme: dark)'), is('(prefers-reduced-motion: reduce)'), is('(prefers-contrast: more)')].join();";
    let frames = format!(
        "<iframe src=http://127.0.0.1:{port}/look-frame></iframe><script>{SEEN}
         onmessage = (e) => {{ window.inner = e.data }}</script>"
    );
    Some(match path {
        // Has a dark side of its own.
        "/look" => format!(
            "<title>Look</title><style>:root{{color-scheme:light dark}}</style>
             <input id=field>{frames}"
        ),
        // Is light, whatever the user prefers.
        "/look-light" => format!(
            "<title>Light</title><meta name=color-scheme content=light><input id=field>{frames}"
        ),
        "/look-frame" => format!(
            "<script>{SEEN} setInterval(() => parent.postMessage(seen(), '*'), 50)</script>"
        ),
        _ => return None,
    })
}

const DARK: Look = Look {
    is_dark: true,
    has_less_motion: false,
    has_more_contrast: false,
};

/// Field and page, as the browser colours them.
const FIELD: &str = "getComputedStyle(field).backgroundColor";
const CANVAS: &str = "(() => { const all = document.createElement('p');
    all.style.backgroundColor = 'Canvas'; document.body.append(all);
    const color = getComputedStyle(all).backgroundColor; all.remove(); return color })()";
const WHITE: &str = "rgb(255, 255, 255)";

impl Rig {
    /// What the page in front and the frame from another site in it see.
    async fn sees(&self, page: &str, frame: &str) {
        self.becomes("seen()", page.into()).await;
        self.becomes("window.inner", frame.into()).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn pages_have_the_users_scheme_and_follow_it() {
    let rig = Rig::new().await;
    rig.look.send_replace(DARK);
    rig.open("t", "/look").await;
    rig.sees("true,false,false", "true,false,false").await;
    // What the browser draws itself is dark too.
    assert_ne!(rig.read(CANVAS).await, WHITE);
    assert_ne!(rig.read(FIELD).await, WHITE);

    rig.look.send_replace(Look::default());
    rig.sees("false,false,false", "false,false,false").await;
    assert_eq!(rig.read(CANVAS).await, WHITE);
    assert_eq!(rig.read(FIELD).await, WHITE);
    assert!(!rig.browser.lock().running.as_ref().unwrap().is_scheme_told);
    // Only the tab's page is left.
    assert!(rig.browser.lock().popups.is_empty());

    // A browser that starts again goes by what it is then, not by what it kept.
    rig.browser.shutdown().await;
    rig.look.send_replace(DARK);
    rig.open("t", "/look").await;
    rig.sees("true,false,false", "true,false,false").await;
    // Nor does it have to be told again when it's the same.
    rig.browser.shutdown().await;
    let mut profiles = std::fs::read_dir(rig._data.path().join("browser")).unwrap();
    let profile = profiles.next().unwrap().unwrap().path();
    assert_eq!(super::super::look::kept_scheme(&profile), Some(true));
    rig.open("t", "/look").await;
    rig.sees("true,false,false", "true,false,false").await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn a_light_page_stays_light_and_so_do_its_frames() {
    let rig = Rig::new().await;
    rig.open("t", "/look-light").await;
    rig.sees("false,false,false", "false,false,false").await;
    rig.look.send_replace(DARK);
    // It hears of it, and that's all. The frame is asked for its page's scheme.
    rig.sees("true,false,false", "false,false,false").await;
    assert_eq!(rig.read(CANVAS).await, WHITE);
    assert_eq!(rig.read(FIELD).await, WHITE);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn pages_have_the_users_motion_and_contrast() {
    let rig = Rig::new().await;
    rig.look.send_replace(Look {
        has_less_motion: true,
        ..Look::default()
    });
    rig.open("t", "/look").await;
    rig.sees("false,true,false", "false,true,false").await;
    rig.look.send_replace(Look {
        has_more_contrast: true,
        ..DARK
    });
    rig.sees("true,false,true", "true,false,true").await;
    rig.look.send_replace(Look::default());
    rig.sees("false,false,false", "false,false,false").await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn pages_are_told_the_scheme_when_the_browser_wont_take_it() {
    let rig = Rig::new().await;
    rig.open("t", "/look").await;
    let running = |inner: &mut Inner| inner.running.as_mut().unwrap().is_scheme_told = true;
    running(&mut rig.browser.lock());
    rig.look.send_replace(Look {
        has_less_motion: true,
        ..Look::default()
    });
    rig.becomes("seen()", "false,true,false".into()).await;
    rig.look.send_replace(DARK);
    rig.sees("true,false,false", "true,false,false").await;
}
