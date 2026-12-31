//! The whole way through a real browser: any that `find` finds. Left out of a
//! plain `cargo test`, which may run where there's none:
//! `cargo test -p ai-leash-core browser -- --ignored`

use super::*;
use crate::app_context::tests::{test_context, TestContext};

mod agent;
mod control;
mod devices;
mod drivers;
mod files;
mod look;
mod tools;

use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::timeout,
};

const VIEW: View = View {
    width: 640,
    height: 480,
    scale: 1.5,
    screen: Screen {
        width: 1920,
        height: 1080,
    },
    emulated: None,
};
/// Long enough for a browser that starts on a busy computer.
const PATIENCE: Duration = Duration::from_secs(20);

struct Rig {
    browser: Browser,
    events: mpsc::UnboundedReceiver<BrowserEvent>,
    /// `http://localhost:<port>`.
    site: String,
    asked: Asked,
    context: TestContext,
    look: watch::Sender<Look>,
    _data: tempfile::TempDir,
}

/// The page at a path: its body, after the headers it sets.
fn page(path: &str, port: &str) -> String {
    let html = |body: &str| format!("Content-Type: text/html\r\n\r\n<!doctype html>{body}");
    let script = |body: &str| {
        format!(
            "Content-Type: text/javascript\r\n\r\nconst say = async (to) => {{
                await fetch('/headers');
                to.postMessage([navigator.userAgent, navigator.appVersion, ...navigator.userAgentData.brands.map((b) => b.brand)].join());
            }}; {body}"
        )
    };
    if let Some(body) = agent::page(path, port)
        .or_else(|| devices::page(path, port))
        .or_else(|| look::page(path, port))
    {
        return html(&body);
    }
    match path {
        "/one" => html("<title>One</title><style>body{margin:0}a,button,input,select,p{position:absolute;left:0;margin:0;height:20px;width:200px}</style>
            <a style=top:0 href=/two>two</a>
            <a style=top:20px href=http://refused.test/>out</a>
            <a style=top:40px target=_blank href=/two>new</a>
            <button style=top:60px onclick=\"window.open('/three')\">pop</button>
            <button style=top:80px onclick=\"document.title=confirm('Sure?')\">ask</button>
            <a style=top:100px href=/file>file</a>
            <input id=field style=top:120px>
            <p style=top:140px>some words</p>
            <button style=top:160px onclick=\"navigator.clipboard.writeText('from a button')\">copy</button>
            <select id=choice style=top:180px><option>first<option>second</select>
            <div id=ball draggable=true style='position:absolute;top:220px;left:0;width:40px;height:40px'></div>
            <div id=net style='position:absolute;top:220px;left:200px;width:80px;height:80px'></div>
            <script>
              net.ondragover = (e) => e.preventDefault();
              net.ondrop = () => (document.title = 'dropped');
            </script>"),
        "/two" => html("<title>Two</title>two"),
        "/three" => html("<title>Three</title>three"),
        "/frames" => html(&format!(
            "<title>Frames</title><style>body{{margin:0}}iframe{{border:0;width:300px;height:40px;display:block}}</style>
            <iframe src=http://127.0.0.1:{port}/field></iframe><iframe src=http://refused.test/></iframe>
            <script>onmessage = (e) => (document.title = e.data)</script>"
        )),
        "/field" => html("<style>body{margin:0}</style><input style='width:200px;height:20px' oninput=\"parent.postMessage(this.value, '*')\">"),
        "/cookie" => html("<title>x</title><script>document.title = document.cookie || 'none'; document.cookie = 'a=1;max-age=9999'</script>"),
        "/may" => html("<title>x</title><script>Promise.all(['camera','microphone','geolocation','notifications'].map(async (name) => (await navigator.permissions.query({ name })).state)).then((all) => (document.title = [...all, document.fullscreenEnabled].join()))</script>"),
        // What it sees itself, a worker, and a frame from another site. A
        // worklet has nothing to say, but has to load.
        "/seen" => html(&format!("<title>x</title><script>
            const name = 'navigator.userAgent + (navigator.userAgentData?.brands ?? []).map((b) => b.brand)';
            const seen = () => ({{
                name: eval(name), isDriven: navigator.webdriver,
                hasMouse: matchMedia('(hover: hover) and (pointer: fine)').matches,
                outer: [outerWidth, outerHeight], screen: [screen.width, screen.height],
            }});
            if (top !== window) top.postMessage(seen(), '*');
            const worker = new Worker(URL.createObjectURL(new Blob([`postMessage(${{name}})`])));
            Promise.all([
                new Promise((done) => (worker.onmessage = (event) => done(event.data))),
                new Promise((done) => (onmessage = (event) => done(event.data))),
                fetch('/headers').then((answer) => answer.text()),
                new OfflineAudioContext(1, 1, 44100).audioWorklet.addModule(URL.createObjectURL(new Blob([''], {{ type: 'text/javascript' }}))),
            ]).then(([worker, frame, headers]) => {{
                window.all = {{ page: seen(), frame, worker, headers }};
                document.title = 'seen';
            }});
            if (top === window) document.write(`<iframe src='http://127.0.0.1:{port}/seen'></iframe>`);
            </script>")),
        // Its workers, each with what it sees and asks for.
        "/workers" => html("<title>x</title><script>
            const shared = new SharedWorker('/shared.js');
            const { serviceWorker } = navigator;
            const names = [
                new Promise((done) => (shared.port.onmessage = (event) => done(event.data))),
                new Promise((done) => (serviceWorker.onmessage = (event) => done(event.data))),
            ];
            serviceWorker.register('/service.js').then(() => serviceWorker.ready)
                .then((worker) => worker.active.postMessage(''));
            Promise.all(names).then((all) => { window.all = all; document.title = 'heard' });
            </script>"),
        "/shared.js" => script("onconnect = (event) => say(event.ports[0])"),
        "/service.js" => script("onmessage = (event) => say(event.source)"),
        "/file" => "Content-Disposition: attachment; filename=a.bin\r\n\r\nbytes".into(),
        _ => html("<title>Lost</title>"),
    }
}

/// What was asked for: each path with its headers.
type Asked = Arc<Mutex<Vec<(String, String)>>>;

async fn serve(listener: TcpListener, asked: Asked) {
    let port = listener.local_addr().unwrap().port().to_string();
    while let Ok((mut socket, _)) = listener.accept().await {
        let (port, asked) = (port.clone(), asked.clone());
        tokio::spawn(async move {
            let mut request = vec![0; 16 * 1024];
            let length = socket.read(&mut request).await.unwrap_or(0);
            let request = String::from_utf8_lossy(&request[..length]).into_owned();
            let path = request.split(' ').nth(1).unwrap_or("/").to_string();
            asked.lock().unwrap().push((path.clone(), request.clone()));
            let head = match path.as_str() {
                "/away" => {
                    "HTTP/1.1 302 Found\r\nLocation: http://refused.test/\r\n\r\n".to_string()
                }
                "/sign-in" => "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\
                    WWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\n\r\n"
                    .to_string(),
                "/slow" => {
                    tokio::time::sleep(Duration::from_millis(1500)).await;
                    "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nslowly".to_string()
                }
                path if path.starts_with("/missing") => {
                    "HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
                        .to_string()
                }
                "/headers" => format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{request}"),
                path => format!(
                    "HTTP/1.1 200 OK\r\nConnection: close\r\n{}",
                    page(path, &port)
                ),
            };
            let _ = socket.write_all(head.as_bytes()).await;
        });
    }
}

impl Rig {
    async fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let site = format!("http://localhost:{}", listener.local_addr().unwrap().port());
        let asked = Asked::default();
        tokio::spawn(serve(listener, asked.clone()));
        let context = test_context();
        let data = tempfile::tempdir().unwrap();
        let (tx, events) = mpsc::unbounded_channel();
        let (look, seen) = watch::channel(Look::default());
        let options = Options {
            data_dir: data.path().join("browser"),
            own: vec![Url::parse("http://localhost:1").unwrap()],
            events: tx,
            display: Box::new(|| None),
            look: seen,
        };
        let browser = Browser::new(context.ctx.clone(), options);
        browser.program().await.expect("no browser to test with");
        Self {
            browser,
            events,
            site,
            asked,
            context,
            look,
            _data: data,
        }
    }

    /// Opens a path in a tab and waits for it to have loaded.
    async fn open(&self, tab: &str, path: &str) -> BrowserState {
        let url = format!("{}{path}", self.site);
        self.browser.show(tab, VIEW);
        self.browser.navigate(tab, &url).await.unwrap();
        self.until(tab, |state| state.url == url && !state.is_loading)
            .await
    }

    /// `open`, for a page that's to be clicked: until it's painted, the browser
    /// drops the clicks. A user doesn't see it before then either.
    async fn open_painted(&self, path: &str) {
        self.open("t", path).await;
        self.becomes(
            "performance.getEntriesByType('paint').length > 0",
            true.into(),
        )
        .await;
    }

    async fn event<T>(&mut self, pick: impl Fn(&BrowserEvent) -> Option<T>) -> T {
        let mut heard = Vec::new();
        let found = timeout(PATIENCE, async {
            loop {
                let event = self.events.recv().await.unwrap();
                if let Some(found) = pick(&event) {
                    return found;
                }
                heard.push(event);
            }
        });
        let found = found.await.ok();
        found.unwrap_or_else(|| panic!("it never came; heard {heard:#?}"))
    }

    /// The tab's state, once `is_it`.
    async fn until(&self, tab: &str, is_it: impl Fn(&BrowserState) -> bool) -> BrowserState {
        let is_so = async {
            loop {
                let state = self.browser.report(tab);
                if is_it(&state) {
                    return state;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        let state = timeout(PATIENCE, is_so).await.ok();
        state.unwrap_or_else(|| panic!("it never came; it's {:#?}", self.browser.report(tab)))
    }

    async fn titled(&self, title: &str) -> BrowserState {
        self.until("t", |state| state.title == title && !state.is_loading)
            .await
    }

    fn mouse(&self, action: &str, x: f64, y: f64) {
        let is_down = action == "down" || action == "drag";
        let event = json!({
            "type": "mouse", "action": if action == "drag" { "move" } else { action },
            "x": x, "y": y, "button": 0, "buttons": u8::from(is_down), "clicks": 1,
            "modifiers": {},
        });
        self.browser
            .input("t", serde_json::from_value(event).unwrap());
    }

    fn click(&self, x: f64, y: f64) {
        for action in ["move", "down", "up"] {
            self.mouse(action, x, y);
        }
    }

    fn press(&self, key: &str, code: &str, key_code: u32, is_ctrl: bool) {
        for is_down in [true, false] {
            let event = json!({
                "type": "key", "isDown": is_down, "key": key, "code": code, "keyCode": key_code,
                "modifiers": { "ctrl": is_ctrl },
            });
            self.browser
                .input("t", serde_json::from_value(event).unwrap());
        }
    }

    async fn read(&self, expression: &str) -> Value {
        let link = self.browser.link("t").unwrap();
        let params = json!({ "expression": expression, "returnByValue": true });
        link.call("Runtime.evaluate", params).await.unwrap()["result"]["value"].clone()
    }

    async fn becomes(&self, expression: &str, value: Value) {
        let is_so = async {
            while self.read(expression).await != value {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        if timeout(PATIENCE, is_so).await.is_err() {
            panic!("{expression} is {}", self.read(expression).await);
        }
    }

    /// The first picture of a page this size, in all its pixels: the ones
    /// drawn while the page takes on the size may have fewer.
    async fn frame(&self, tab: &str, width: u32, height: u32) -> Arc<Frame> {
        let mut seen = 0;
        let found = timeout(PATIENCE, async {
            loop {
                let frame = self.browser.next_frame(tab, seen).await.unwrap();
                let scaled = |length: u32| (f64::from(length) * VIEW.scale) as u32;
                assert_eq!(f64::from(frame.scale), VIEW.scale);
                if pixels(&frame) == (scaled(width), scaled(height)) {
                    return frame;
                }
                seen = frame.number;
            }
        });
        let found = found.await.ok();
        found.unwrap_or_else(|| panic!("no picture of {tab} at {width}x{height}"))
    }
}

fn pixels(frame: &Frame) -> (u32, u32) {
    let picture = image::load_from_memory(&frame.jpeg).unwrap();
    (picture.width(), picture.height())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn a_tab_shows_its_page_in_the_screens_own_pixels() {
    let rig = Rig::new().await;
    rig.open("t", "/one").await;
    let state = rig.titled("One").await;
    assert_eq!(state.url, format!("{}/one", rig.site));
    assert!(!state.can_go_back && !state.can_go_forward);
    rig.frame("t", 640, 480).await;

    let bigger = View {
        width: 900,
        height: 700,
        ..VIEW
    };
    rig.browser.show("t", bigger);
    rig.frame("t", 900, 700).await;

    // Two tabs at once, each with its own pictures.
    rig.open("other", "/two").await;
    rig.frame("other", 640, 480).await;
    let seen = rig.frame("t", 900, 700).await.number;
    rig.read("document.body.style.background = 'red'").await;
    let next = timeout(PATIENCE, rig.browser.next_frame("t", seen)).await;
    assert!(next.unwrap().unwrap().number > seen);

    // Hidden, it runs on without pictures; shown again, they're back.
    let wait = |tab: &'static str| {
        let browser = rig.browser.clone();
        tokio::spawn(async move { browser.next_frame(tab, u32::MAX).await })
    };
    let waiting = wait("t");
    tokio::time::sleep(Duration::from_millis(50)).await;
    rig.browser.hide("t");
    assert_eq!(waiting.await.unwrap(), None);
    assert_eq!(rig.browser.next_frame("t", 0).await, None);
    rig.read("document.title = 'still here'").await;
    rig.titled("still here").await;
    let small = View {
        width: 300,
        height: 200,
        ..VIEW
    };
    rig.browser.show("t", small);
    rig.frame("t", 300, 200).await;
    let waiting = wait("t");
    tokio::time::sleep(Duration::from_millis(50)).await;
    rig.browser.close("t");
    assert_eq!(waiting.await.unwrap(), None);
    rig.browser.shutdown().await;
}

/// As the browser does now and then by itself.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn a_picture_that_never_comes_is_asked_for_again() {
    let rig = Rig::new().await;
    rig.open("t", "/two").await;
    rig.frame("t", 640, 480).await;
    let bigger = View {
        width: 900,
        height: 700,
        ..VIEW
    };
    rig.browser.show("t", bigger);
    // Before it has drawn one.
    let link = rig.browser.link("t").unwrap();
    let began = Instant::now();
    while began.elapsed() < FIRST_PICTURE / 2 {
        let stopped = link.call("Page.stopScreencast", json!({})).await;
        stopped.unwrap();
    }
    rig.frame("t", 900, 700).await;
    rig.browser.shutdown().await;
}

/// Its size changes and nothing else does, so no other picture comes to make up
/// for one that's missing.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn a_still_page_is_pictured_in_every_size_it_gets() {
    let rig = Rig::new().await;
    rig.open("t", "/two").await;
    rig.frame("t", 640, 480).await;
    for turn in 0..60 {
        match turn % 4 {
            // As when its tab is switched away from meanwhile.
            1 => rig.browser.hide("t"),
            // While it loads.
            2 => {
                let url = format!("{}/two", rig.site);
                rig.browser.navigate("t", &url).await.unwrap();
            }
            _ => {}
        }
        // Even, so there's no part of a pixel at the screen's scale.
        let (mut width, height) = (300 + turn * 8, 700 - turn * 6);
        // Several close together, as while a panel is dragged wider.
        for _ in 0..=turn % 3 {
            width += 2;
            let view = View {
                width,
                height,
                ..VIEW
            };
            rig.browser.show("t", view);
        }
        rig.frame("t", width, height).await;
    }
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn only_allowed_sites_load_however_a_page_gets_there() {
    let rig = Rig::new().await;
    let blocked = |state: &BrowserState| {
        let blocked = state.blocked.clone()?;
        Some((blocked.host, blocked.is_in_page))
    };
    let refused = |is_in_page| Some(("refused.test".to_string(), is_in_page));

    // Typed, and by a redirect: nothing is open to keep.
    let state = rig
        .browser
        .navigate("t", "http://refused.test/")
        .await
        .unwrap();
    assert_eq!(blocked(&state), refused(false));
    let away = format!("{}/away", rig.site);
    rig.browser.show("t", VIEW);
    rig.browser.navigate("t", &away).await.unwrap();
    let state = rig
        .until("t", |state| state.blocked.is_some() && !state.is_loading)
        .await;
    assert_eq!(blocked(&state), refused(false));

    // A link: the page stays.
    rig.open_painted("/one").await;
    rig.click(5.0, 30.0);
    let state = rig.until("t", |state| state.blocked.is_some()).await;
    assert_eq!(blocked(&state), refused(true));
    assert_eq!(state.url, format!("{}/one", rig.site));
    rig.browser.dismiss_blocked("t");

    // A frame, while the one beside it loads.
    rig.open("t", "/frames").await;
    let state = rig.browser.report("t");
    assert_eq!(blocked(&state), refused(true));

    // AI Leash's own address.
    let own = "http://localhost:1/";
    let state = rig.browser.navigate("t", own).await.unwrap();
    assert_eq!(blocked(&state), Some((String::new(), false)));

    // On the list now, it's asked for (and there's no such server).
    rig.context
        .ctx
        .state
        .device_preferences
        .lock()
        .unwrap()
        .browser_allowed_sites = vec!["refused.test".into()];
    rig.browser
        .navigate("t", "http://refused.test/")
        .await
        .unwrap();
    let state = rig.until("t", |state| state.error.is_some()).await;
    assert_eq!(blocked(&state), None);
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn new_windows_open_in_the_same_tab() {
    let rig = Rig::new().await;
    rig.open_painted("/one").await;
    rig.click(5.0, 50.0);
    rig.titled("Two").await;
    rig.open_painted("/one").await;
    rig.click(5.0, 70.0);
    let state = rig.titled("Three").await;
    assert_eq!(state.url, format!("{}/three", rig.site));
    assert!(rig.browser.lock().popups.is_empty());

    // And back through them.
    rig.until("t", |state| state.can_go_back).await;
    rig.browser.history("t", HistoryAction::Back).await.unwrap();
    rig.titled("One").await;
    let state = rig.until("t", |state| state.can_go_forward).await;
    assert!(state.can_go_back);
    rig.browser
        .history("t", HistoryAction::Forward)
        .await
        .unwrap();
    rig.titled("Three").await;
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn the_keyboard_the_pointer_and_the_clipboard_reach_the_page() {
    let mut rig = Rig::new().await;
    rig.open_painted("/one").await;
    rig.click(5.0, 130.0);
    let cursor = |event: &BrowserEvent| match event {
        BrowserEvent::Cursor { cursor, .. } => Some(cursor.clone()),
        _ => None,
    };
    assert_eq!(rig.event(cursor).await, "text");
    rig.press("h", "KeyH", 72, false);
    rig.press("i", "KeyI", 73, false);
    let pasted = InputEvent::Text {
        text: " 日本".into(),
    };
    rig.browser.input("t", pasted);
    rig.becomes("field.value", "hi 日本".into()).await;
    rig.press("a", "KeyA", 65, true);
    rig.press("c", "KeyC", 67, true);
    let copied = |event: &BrowserEvent| match event {
        BrowserEvent::Copied { text } => Some(text.clone()),
        _ => None,
    };
    assert_eq!(rig.event(copied).await, "hi 日本");
    rig.press("x", "KeyX", 88, true);
    assert_eq!(rig.event(copied).await, "hi 日本");
    rig.becomes("field.value", "".into()).await;
    let composing = |text: &str| InputEvent::Composing { text: text.into() };
    rig.browser.input("t", composing("に"));
    rig.browser.input("t", composing("にほ"));
    rig.becomes("field.value", "にほ".into()).await;
    rig.browser
        .input("t", InputEvent::Text { text: "日".into() });
    rig.becomes("field.value", "日".into()).await;

    rig.mouse("move", 20.0, 150.0);
    rig.mouse("move", 5.0, 10.0);
    assert_eq!(rig.event(cursor).await, "pointer");
    rig.click(5.0, 170.0);
    assert_eq!(rig.event(copied).await, "from a button");

    // A frame in a process of its own.
    rig.open("t", "/frames").await;
    // Until it's drawn, there's nothing to click.
    let typed = async {
        while !rig.browser.report("t").title.starts_with('k') {
            rig.click(20.0, 10.0);
            rig.press("k", "KeyK", 75, false);
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    timeout(PATIENCE, typed).await.expect("nothing was typed");
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn dialogs_menus_and_drags_work_without_a_window() {
    let rig = Rig::new().await;
    rig.open_painted("/one").await;
    for (is_accepted, title) in [(true, "true"), (false, "false")] {
        rig.click(5.0, 90.0);
        let state = rig.until("t", |state| state.dialog.is_some()).await;
        let dialog = state.dialog.unwrap();
        assert_eq!(
            (dialog.kind, dialog.message.as_str()),
            (DialogKind::Confirm, "Sure?")
        );
        rig.browser.answer_dialog("t", is_accepted, None);
        let state = rig.titled(title).await;
        assert_eq!(state.dialog, None);
    }

    // Nothing to print on, and nobody to ask.
    rig.read("onafterprint = () => (document.title = 'printed')")
        .await;
    rig.read("print()").await;
    rig.titled("printed").await;

    // The menu is part of the page while it's open.
    rig.click(5.0, 190.0);
    rig.becomes("choice.matches(':open')", true.into()).await;
    assert_eq!(rig.read("choice.offsetWidth").await, 200);
    rig.press("ArrowDown", "ArrowDown", 40, false);
    rig.press("Enter", "Enter", 13, false);
    rig.becomes("choice.value", "second".into()).await;
    rig.becomes("choice.getAttribute('data-ai-leash-open')", Value::Null)
        .await;
    let style = rig.read("choice.getAttribute('style')").await;
    assert_eq!(style, "top:180px");

    rig.mouse("move", 10.0, 230.0);
    rig.mouse("down", 10.0, 230.0);
    for x in [40.0, 80.0, 120.0, 160.0, 220.0, 230.0] {
        rig.mouse("drag", x, 235.0);
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    rig.mouse("up", 230.0, 235.0);
    rig.titled("dropped").await;
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn what_doesnt_load_says_why_and_pages_get_no_permissions() {
    let rig = Rig::new().await;
    // A port nobody listens on.
    let free = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = free.local_addr().unwrap().port();
    drop(free);
    let down = format!("http://localhost:{port}/");
    rig.browser.show("t", VIEW);
    rig.browser.open("t", &down).await.unwrap();
    let state = rig.until("t", |state| state.error.is_some()).await;
    let expected = format!("localhost:{port} refused to connect. Is the server running?");
    assert_eq!((state.error.unwrap(), state.url), (expected, down));

    // A download leaves an open page be.
    rig.open_painted("/one").await;
    rig.click(5.0, 110.0);
    tokio::time::sleep(Duration::from_millis(500)).await;
    let state = rig.browser.report("t");
    assert_eq!((state.error, state.is_loading), (None, false));
    assert_eq!(state.url, format!("{}/one", rig.site));
    let file = format!("{}/file", rig.site);
    rig.browser.navigate("new", &file).await.unwrap();
    let state = rig.until("new", |state| state.error.is_some()).await;
    assert!(state.error.unwrap().contains("download"));

    // Its sign-in prompt would be one that nobody sees.
    let sign_in = format!("{}/sign-in", rig.site);
    rig.browser.navigate("t", &sign_in).await.unwrap();
    rig.until("t", |state| state.error.is_some() && !state.is_loading)
        .await;

    rig.open("t", "/may").await;
    rig.titled("denied,denied,denied,denied,false").await;
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn an_address_typed_first_that_refuses_connections_says_so() {
    let rig = Rig::new().await;
    // A port nobody listens on.
    let free = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = free.local_addr().unwrap().port();
    drop(free);
    let typed = format!("localhost:{port}");
    rig.browser.show("t", VIEW);
    rig.browser.navigate("t", &typed).await.unwrap();
    let expected = format!("{typed} refused to connect. Is the server running?");
    // The first time, and after a reload. It stays: the browser's own page
    // would try again after a second, and take the reason off the tab.
    for is_reload in [false, true] {
        if is_reload {
            let reload = rig.browser.history("t", HistoryAction::Reload);
            reload.await.unwrap();
            rig.until("t", |state| state.is_loading).await;
        }
        let state = rig
            .until("t", |state| state.error.is_some() && !state.is_loading)
            .await;
        assert_eq!(state.error.as_deref(), Some(expected.as_str()));
        tokio::time::sleep(Duration::from_secs(3)).await;
        let state = rig.browser.report("t");
        assert_eq!(state.error.as_deref(), Some(expected.as_str()));
    }
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn data_outlives_the_browser_until_its_cleared() {
    let rig = Rig::new().await;
    rig.open("t", "/cookie").await;
    rig.titled("none").await;
    rig.browser.shutdown().await;

    rig.open("t", "/cookie").await;
    rig.titled("a=1").await;
    // Without the pages of last time, which nobody would see.
    assert!(rig.browser.lock().popups.is_empty());
    // The open page loads again, signed out.
    rig.browser.clear_data().await.unwrap();
    rig.titled("none").await;

    // Ended from outside, the tab says so, and another try starts it anew.
    let crash = |inner: &mut Inner| inner.running.as_mut().unwrap().process.crash();
    crash(&mut rig.browser.lock());
    let state = rig.until("t", |state| state.error.is_some()).await;
    assert_eq!(state.error.as_deref(), Some("The browser stopped."));
    rig.browser
        .history("t", HistoryAction::Reload)
        .await
        .unwrap();
    // Not its cookie, which it may not have saved yet.
    rig.becomes("location.pathname", "/cookie".into()).await;
    assert_eq!(rig.browser.report("t").error, None);
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn sites_see_the_browser_as_it_is_in_a_window() {
    let rig = Rig::new().await;
    rig.open("t", "/seen").await;
    rig.titled("seen").await;
    let all = rig.read("window.all").await;
    let names = [&all["page"]["name"], &all["frame"]["name"], &all["worker"]];
    for name in names.map(|name| name.as_str().unwrap()) {
        assert!(!name.contains("Headless"), "{name}");
        assert!(name.contains("Chrome/"), "{name}");
        // The client hints, which an override can lose.
        assert!(name.contains("Chromium"), "{name}");
    }
    // Drawn by the graphics card, or the system's stand-in for one.
    let graphics = rig.read("(() => { const gl = document.createElement('canvas').getContext('webgl');
        return gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL) })()");
    let graphics = graphics.await;
    let graphics = graphics.as_str().expect("no WebGL");
    assert!(!graphics.contains("SwiftShader"), "{graphics}");
    let headers = all["headers"].as_str().unwrap().to_lowercase();
    assert!(!headers.contains("headless"), "{headers}");
    for place in ["page", "frame"] {
        let seen = &all[place];
        assert_eq!(seen["isDriven"], false, "{place}");
        assert_eq!(seen["hasMouse"], true, "{place}");
        // Brave blurs these, so not to the pixel.
        for (side, length) in [VIEW.width, VIEW.height].into_iter().enumerate() {
            let outer = seen["outer"][side].as_u64().unwrap();
            assert!(outer >= length.into(), "{place} {seen}");
            let screen = seen["screen"][side].as_u64().unwrap();
            assert!(screen > length.into(), "{place} {seen}");
        }
    }
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn workers_and_all_they_ask_for_have_the_browsers_name_too() {
    let rig = Rig::new().await;
    rig.open("t", "/workers").await;
    rig.titled("heard").await;
    for name in rig.read("window.all").await.as_array().unwrap() {
        let name = name.as_str().unwrap();
        assert!(!name.contains("Headless"), "{name}");
        assert!(name.contains("Chrome/"), "{name}");
        assert!(name.contains("Chromium"), "{name}");
    }
    let asked = std::mem::take(&mut *rig.asked.lock().unwrap());
    for path in ["/workers", "/shared.js", "/service.js", "/headers"] {
        assert!(asked.iter().any(|(asked, _)| asked == path), "{path}");
    }
    for (path, headers) in asked {
        assert!(headers.contains(" Chrome/"), "{path} {headers}");
    }

    // Attached to, it would run on for ever.
    let connection = rig.browser.connection().unwrap();
    let only = json!({ "filter": [{ "type": "service_worker" }] });
    let left = || connection.call(None, "Target.getTargets", only.clone());
    assert_ne!(left().await.unwrap()["targetInfos"], json!([]));
    tokio::time::sleep(SERVICE_WORKER_IDLE * 3).await;
    let used = left().await.unwrap();
    assert_ne!(used["targetInfos"], json!([]), "its page is still there");
    rig.browser.close("t");
    let ended = timeout(PATIENCE, async {
        while left().await.unwrap()["targetInfos"] != json!([]) {
            tokio::time::sleep(ASK_AGAIN).await;
        }
    });
    ended.await.expect("it runs on");
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn only_we_can_reach_it_and_it_ends_with_us() {
    let program = find::find("").expect("no browser to test with");
    let profile = tempfile::tempdir().unwrap();
    let launched = launch::launch(&program, profile.path(), Some(VIEW.display())).await;
    let mut launched = launched.unwrap();
    // Where it notes the port it listens on.
    assert!(!profile.path().join("DevToolsActivePort").exists());
    // As when AI Leash is gone, without a word.
    drop((launched.connection, launched.events));
    let ended = timeout(PATIENCE, launched.process.ended()).await;
    ended.expect("it runs on");
}
