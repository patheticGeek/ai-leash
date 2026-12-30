//! The project's HTML files in Browser tabs, in a real browser.

use super::*;
use std::fs;

const INDEX: &str = "<!doctype html><title>Index</title><link rel=stylesheet href=style.css>
    <style>body{margin:0}a,button{position:absolute;left:0;height:20px;width:200px}</style>
    <a style=top:0 href=docs>docs</a>
    <a style=top:20px href=/about?x=1#y>about</a>
    <a style=top:40px href=notes.md>notes</a>
    <a style=top:60px href=http://refused.test/a>site</a>
    <a style=top:80px target=_blank href=/about>new</a>
    <a style=top:100px href=mailto:a@b.test>mail</a>
    <button style=top:120px onclick=\"location.href = 'http://refused.test/b'\">script</button>
    <a style=top:140px href=/gone>gone</a>
    <script type=module>
      import { word } from './word.js';
      const status = async (path) => (await fetch(path)).status;
      window.all = [
        word, getComputedStyle(document.body).color, (await (await fetch('/data.json')).json()).a,
        await status('.env'), await status('/.git/config'), await status('/%2e%2e/secret'),
        isSecureContext,
      ];
      document.title = 'ready';
    </script>";

const FILES: &[(&str, &str)] = &[
    ("p/index.html", INDEX),
    ("p/style.css", "body { color: rgb(1, 2, 3) }"),
    ("p/word.js", "export const word = 'wörd'"),
    ("p/data.json", "{ \"a\": 7 }"),
    ("p/notes.md", "# Notes"),
    ("p/.env", "SECRET=1"),
    ("p/.git/config", "x"),
    (
        "p/about.html",
        "<title>About</title><a href=notes.md>notes</a>",
    ),
    (
        "p/docs/index.html",
        "<title>Docs</title><script src=here.js></script>",
    ),
    ("p/docs/here.js", "document.title = 'here'"),
    ("secret", "x"),
];

impl Rig {
    fn write(&self, files: &[(&str, &str)]) {
        for (name, text) in files {
            let file = self._data.path().join(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
    }

    fn root(&self) -> PathBuf {
        self._data.path().join("p")
    }

    fn file(&self, path: &str) -> String {
        let file = self.root().canonicalize().unwrap().join(path);
        Url::from_file_path(file).unwrap().into()
    }

    async fn open_page(&self, path: &str, trail: Option<Trail>, again: bool) -> BrowserState {
        self.browser.show("t", VIEW);
        let root = self.root();
        let opened = self.browser.open_file("t", &root, path, trail, again);
        opened.await.unwrap()
    }

    /// Clicks once the page is painted.
    async fn press_at(&self, y: f64) {
        self.becomes(
            "performance.getEntriesByType('paint').length > 0",
            true.into(),
        )
        .await;
        self.click(5.0, y);
    }

    async fn link(&mut self) -> String {
        self.event(|event| match event {
            BrowserEvent::Link { url, .. } => Some(url.clone()),
            _ => None,
        })
        .await
    }
}

fn trail_of(state: &BrowserState) -> (Vec<&str>, usize) {
    let trail = state.trail.as_ref().unwrap();
    (
        trail.pages.iter().map(|page| page.url.as_str()).collect(),
        trail.at,
    )
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_html_file_is_a_page_of_its_project() {
    let mut rig = Rig::new().await;
    rig.write(FILES);
    rig.open_page("index.html", None, false).await;
    let state = rig.titled("ready").await;
    assert_eq!(state.url, rig.file("index.html"));
    assert_eq!(trail_of(&state), (vec!["/index.html"], 0));
    let all = rig.read("window.all").await;
    assert_eq!(all, json!(["wörd", "rgb(1, 2, 3)", 7, 404, 404, 404, true]));
    rig.frame("t", 640, 480).await;

    // Its links: a folder, a name without its ending, and nothing.
    rig.press_at(10.0).await;
    let state = rig.titled("here").await;
    assert_eq!(state.url, rig.file("docs/index.html"));
    assert_eq!(trail_of(&state).0, ["/index.html", "/docs/"]);
    rig.browser.history("t", HistoryAction::Back).await.unwrap();
    rig.titled("ready").await;
    rig.press_at(30.0).await;
    let state = rig.titled("About").await;
    assert_eq!(state.url, format!("{}?x=1", rig.file("about.html")));
    let state = rig.until("t", |state| trail_of(state).1 == 1).await;
    assert_eq!(trail_of(&state).0, ["/index.html", "/about?x=1#y"]);
    assert_eq!(state.trail.unwrap().pages[1].path, "/about.html");
    rig.browser.history("t", HistoryAction::Back).await.unwrap();
    rig.titled("ready").await;
    rig.press_at(90.0).await;
    rig.titled("About").await;
    rig.browser.history("t", HistoryAction::Back).await.unwrap();
    rig.titled("ready").await;
    rig.press_at(150.0).await;
    let state = rig.titled("Not found").await;
    assert_eq!(state.url, rig.file("gone"));

    // Those that lead elsewhere are for the window, and the page stays.
    rig.browser.history("t", HistoryAction::Back).await.unwrap();
    rig.titled("ready").await;
    for (y, url) in [
        (50.0, rig.file("notes.md")),
        (70.0, "http://refused.test/a".into()),
        (110.0, "mailto:a@b.test".into()),
        (130.0, "http://refused.test/b".into()),
    ] {
        rig.press_at(y).await;
        assert_eq!(rig.link().await, url);
    }
    // A script by itself opens nothing.
    rig.read("location.href = 'http://refused.test/c'").await;
    rig.read("location.href = '/notes.md'").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let state = rig.browser.report("t");
    assert_eq!((state.blocked, state.error), (None, None));
    assert_eq!(state.url, rig.file("index.html"));
    while let Ok(event) = rig.events.try_recv() {
        assert!(!matches!(event, BrowserEvent::Link { .. }), "{event:?}");
    }
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_html_file_loads_from_the_web() {
    let rig = Rig::new().await;
    let site = &rig.site;
    let page = format!(
        "<!doctype html><title>x</title><script src='{site}/script'></script>
        <iframe src='{site}/frame'></iframe><iframe src='http://refused.test/'></iframe>
        <script>
            fetch('{site}/fetch', {{ mode: 'no-cors', method: 'POST', body: 'x' }})
                .finally(() => (document.title = 'tried'));
        </script>"
    );
    rig.write(&[("p/index.html", &page)]);
    rig.open_page("index.html", None, false).await;
    rig.titled("tried").await;
    // A website in a frame has to be allowed, as in any page.
    let state = rig.until("t", |state| state.blocked.is_some()).await;
    let blocked = state.blocked.unwrap();
    assert_eq!(
        (blocked.host.as_str(), blocked.is_in_page),
        ("refused.test", true)
    );
    let has_asked = |path: &str| rig.asked.lock().unwrap().iter().any(|(at, _)| at == path);
    for path in ["/script", "/fetch", "/frame"] {
        rig.until("t", |_| has_asked(path)).await;
    }
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_html_files_tab_takes_sizes_and_the_users_look() {
    let rig = Rig::new().await;
    rig.write(&[(
        "p/index.html",
        "<!doctype html><meta name=viewport content='width=device-width'><title>Sized</title>",
    )]);
    rig.look.send_modify(|look| look.is_dark = true);
    rig.open_page("index.html", None, false).await;
    rig.titled("Sized").await;
    let is_dark = "matchMedia('(prefers-color-scheme: dark)').matches";
    rig.becomes(is_dark, true.into()).await;
    let phone = device("iPhone 16").unwrap();
    let view = View {
        width: phone.width,
        height: phone.height,
        emulated: Some(Emulated {
            device: Some(phone),
            scale: phone.scale,
            has_touch: true,
        }),
        ..VIEW
    };
    rig.browser.show("t", view);
    rig.becomes(
        "[innerWidth, innerHeight, devicePixelRatio, navigator.maxTouchPoints > 0].join()",
        format!("{},{},{},true", phone.width, phone.height, phone.scale).into(),
    )
    .await;
    rig.browser
        .history("t", HistoryAction::Reload)
        .await
        .unwrap();
    rig.becomes("/iPhone/.test(navigator.userAgent)", true.into())
        .await;
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_html_files_tab_goes_on_after_a_restart() {
    let rig = Rig::new().await;
    rig.write(FILES);
    let place = |url: &str| trail::Place {
        url: url.into(),
        ..Default::default()
    };
    let trail = Trail {
        pages: ["/index.html", "/about", "/docs/"].map(place).into(),
        at: 1,
        ..Trail::default()
    };
    rig.open_page("index.html", Some(trail), false).await;
    let state = rig.titled("About").await;
    let state = match state.can_go_back {
        true => state,
        false => rig.until("t", |state| state.can_go_back).await,
    };
    assert!(state.can_go_forward);
    rig.browser.history("t", HistoryAction::Back).await.unwrap();
    rig.titled("ready").await;
    let state = rig.until("t", |state| !state.can_go_back).await;
    assert_eq!(trail_of(&state).0.len(), 3);
    for title in ["About", "here"] {
        rig.browser
            .history("t", HistoryAction::Forward)
            .await
            .unwrap();
        rig.titled(title).await;
    }

    // Opened once more, it's read again, from the file.
    let state = rig.open_page("index.html", None, false).await;
    assert_eq!(state.title, "here");
    rig.write(&[("p/index.html", "<title>Changed</title>")]);
    rig.open_page("index.html", None, true).await;
    let state = rig.titled("Changed").await;
    assert_eq!(trail_of(&state).0, ["/index.html"]);

    // A website doesn't open there, nor the page anywhere else.
    let state = rig.browser.navigate("t", &rig.site).await.unwrap();
    assert!(state.blocked.is_some());
    let address = rig.browser.lock().address("t").unwrap();
    let state = rig.browser.navigate("web", &address).await.unwrap();
    assert!(state.blocked.is_some());
    let root = rig.root();
    let state = rig
        .browser
        .open_file("bad", &root, "gone.html", None, false);
    assert!(state.await.unwrap().error.is_some());
    rig.browser.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agent_opens_the_projects_html_files() {
    let mut rig = Rig::with_tools().await;
    rig.write(FILES);
    let index = "p/index.html";
    let said = rig.tool("browser_navigate", json!({ "url": index })).await;
    assert!(said.contains(&rig.file("index.html")), "{said}");
    assert!(!said.contains("project-"), "{said}");
    let path = rig.event(|event| match event {
        BrowserEvent::Opened { path, .. } => path.clone(),
        _ => None,
    });
    assert!(path.await.ends_with(index));

    let reference = |line: &str| {
        let line = said.lines().find(|shown| shown.contains(line)).unwrap();
        let (_, rest) = line.split_once("[ref=").unwrap();
        rest.split_once(']').unwrap().0.to_string()
    };
    let click = |target: String| rig.tool("browser_click", json!({ "target": target }));
    let answer = click(reference("link \"site\"")).await;
    assert!(
        answer.contains("leads to http://refused.test/a"),
        "{answer}"
    );
    let answer = click(reference("link \"notes\"")).await;
    assert!(answer.contains("notes.md, which isn't a page"), "{answer}");
    let answer = click(reference("link \"about\"")).await;
    assert!(answer.contains("- Page Title: About"), "{answer}");
    let answer = rig.tool("browser_navigate_back", json!({})).await;
    assert!(answer.contains(&rig.file("index.html")), "{answer}");

    // Another page of the project opens there too, and a website doesn't.
    let docs = rig.file("docs/index.html");
    let said = rig.tool("browser_navigate", json!({ "url": docs })).await;
    assert!(said.contains("- Page Title: here") && !said.contains("another one"));
    let site = rig.at("/two");
    let said = rig.tool("browser_navigate", json!({ "url": site })).await;
    assert!(said.contains("don't share a tab") && said.contains("- Page Title: Two"));
    let said = rig.tool("browser_navigate", json!({ "url": index })).await;
    assert!(said.contains(&rig.file("index.html")), "{said}");
    let list = json!({ "action": "list" });
    let said = rig.tool("browser_tabs", list).await;
    assert_eq!(said.lines().count(), 3, "{said}");
    let other = json!({ "url": rig.file("notes.md") });
    let said = rig.answer(
        crate::thread_context::BackendKind::Acp,
        "browser_navigate",
        other,
    );
    assert!(said.await.unwrap_err().contains("your own tools"));
}
