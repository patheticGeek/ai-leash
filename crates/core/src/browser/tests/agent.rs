//! What an agent does in a tab, in a real browser.

use super::*;
use crate::browser::{AgentPage, Level};

/// The pages these tests go to; `port` is the server's.
pub(super) fn page(path: &str, port: &str) -> Option<String> {
    Some(match path {
        "/form" => "<title>Form</title><style>#veil{position:fixed;inset:0;background:#fff8}</style>
            <h1>Sign up</h1>
            <form onsubmit=\"event.preventDefault(); said.textContent = 'Hello ' + who.value + ', ' + size.value\">
              <label>Name <input id=who value=old></label>
              <label>Born <input id=born type=date></label>
              <label>Size <select id=size><option value=s>Small<option value=l>Large</select></label>
              <button>Send</button>
            </form>
            <p id=said></p>
            <div onclick=\"said.textContent = 'card'\">A card to click</div>
            <button disabled>Never</button>
            <button onclick=\"veil.hidden = false\">Cover</button>
            <button onclick=\"setTimeout(() => (late.disabled = false), 700)\">Soon</button>
            <button id=late disabled onclick=\"said.textContent = 'late'\">Late</button>
            <button onclick=\"said.textContent = confirm('Sure?')\">Ask</button>
            <a href=/two>Next</a> <a href=http://refused.test/x>Out</a>
            <button onclick=\"fetch('/slow').then((a) => a.text()).then((t) => (said.textContent = t))\">Fetch</button>
            <input type=file aria-label=Upload>
            <div style=height:3000px></div>
            <my-box></my-box>
            <div id=veil hidden>wait</div>
            <script>
              customElements.define('my-box', class extends HTMLElement {
                connectedCallback() {
                  this.attachShadow({ mode: 'open' }).innerHTML = '<button>Deep</button>';
                  this.shadowRoot.firstChild.onclick = () => (said.textContent = 'deep');
                }
              });
            </script>"
            .into(),
        "/outer" => format!(
            "<title>Outer</title><style>body{{margin:0}}iframe{{border:3px solid;width:400px;height:200px;margin:50px 0 0 70px;display:block}}</style>
             <iframe title=near src=/inner></iframe><iframe title=far src=http://127.0.0.1:{port}/middle></iframe>
             <iframe title=no src=http://refused.test/></iframe>"
        ),
        "/middle" => format!(
            "<style>body{{margin:0}}</style><iframe title=deep style='margin:20px' src=http://localhost:{port}/inner></iframe>"
        ),
        "/inner" => "<style>body{margin:0}button{margin:30px;width:60px;height:20px}</style>
            <button onclick=\"this.textContent = event.isTrusted ? 'Hit' : 'Faked'\">Press</button><input aria-label=Word>"
            .into(),
        "/noisy" => "<title>Noisy</title><script>
            console.log('hi', 3, { a: 1 }, ['x']); console.warn('careful');
            fetch('/missing'); setTimeout(() => { throw new Error('broke') });
            </script><img src=/missing.png>"
            .into(),
        "/alerts" => "<title>Alerts</title><script>alert('Welcome')</script><p>after</p>".into(),
        "/tall" => "<title>Tall</title><style>body{margin:0;background:#00f}div{height:2000px;background:#f00}</style><div></div>".into(),
        _ => return None,
    })
}

impl Rig {
    /// A tab an agent opened.
    pub(super) async fn agent(&self) -> AgentPage {
        self.browser.agent("thread").open().await.unwrap()
    }

    pub(super) fn at(&self, path: &str) -> String {
        format!("{}{path}", self.site)
    }
}

/// The ref of the line that starts so.
pub(super) async fn find(page: &AgentPage, line: &str) -> String {
    let all = page.snapshot(None, None).await.unwrap();
    let found = all
        .lines()
        .find(|shown| shown.trim_start().starts_with(&format!("- {line}")));
    let found = found.unwrap_or_else(|| panic!("no {line} in\n{all}"));
    let (_, number) = found.split_once("[ref=").unwrap();
    number.split_once(']').unwrap().0.to_string()
}

async fn click(page: &AgentPage, line: &str) -> Result<(), String> {
    let click = crate::browser::Click {
        button: 0,
        count: 1,
        modifiers: Default::default(),
    };
    page.click(&find(page, line).await, click).await
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agent_reads_a_page_and_fills_it_in() {
    let rig = Rig::new().await;
    let page = rig.agent().await;
    let error = page.snapshot(None, None).await.unwrap_err();
    assert!(error.contains("browser_navigate"), "{error}");
    page.go(&rig.at("/form")).await.unwrap();
    assert_eq!(page.status(), Some((200, "OK".into())));
    let first = page.news().await.unwrap().unwrap();
    assert!(first.starts_with("- heading \"Sign up\" [level=1] [ref=e1]\n"));
    assert_eq!(page.news().await.unwrap(), None);

    let name = find(&page, "textbox \"Name\"").await;
    page.fill(&name, "Ada", false, false).await.unwrap();
    page.fill(&name, " L", true, false).await.unwrap();
    let born = find(&page, "date \"Born\"").await;
    page.fill(&born, "1815-12-10", false, false).await.unwrap();
    assert!(page.fill(&born, "tomorrow", false, false).await.is_err());
    let size = find(&page, "combobox \"Size\"").await;
    let error = page.choose(&size, &["Huge".into()]).await.unwrap_err();
    assert!(error.contains("Small, Large"), "{error}");
    page.choose(&size, &["Large".into()]).await.unwrap();
    click(&page, "button \"Send\"").await.unwrap();
    let after = page.snapshot(None, None).await.unwrap();
    assert!(after.contains("Hello Ada L, l"), "{after}");
    assert!(
        after.contains("- date \"Born\" [ref=") && after.contains("/1815"),
        "{after}"
    );
    page.fill(&name, "Grace", false, true).await.unwrap();
    assert!(page.wait(Some("hello  grace"), None, None).await.unwrap());
    // The words of something that only a click handler makes a button.
    let card = find(&page, "text [ref=e20]").await;
    assert_eq!(page.label(&card).unwrap(), "text \"A card to click\"");
    click(&page, "text [ref=e20]").await.unwrap();
    click(&page, "button \"Deep\"").await.unwrap();
    assert!(page.wait(Some("deep"), None, None).await.unwrap());
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn a_click_waits_until_it_can_be_made_and_for_what_comes_of_it() {
    let rig = Rig::new().await;
    let page = rig.agent().await;
    page.go(&rig.at("/form")).await.unwrap();
    let error = click(&page, "button \"Never\"").await.unwrap_err();
    assert!(
        error.contains("button \"Never\", but it's disabled"),
        "{error}"
    );
    let late = find(&page, "button \"Late\"").await;
    click(&page, "button \"Soon\"").await.unwrap();
    page.hover(&late).await.unwrap();
    click(&page, "button \"Late\"").await.unwrap();
    assert!(page.wait(Some("late"), None, None).await.unwrap());

    // The answer takes longer than an action settles by itself.
    click(&page, "button \"Fetch\"").await.unwrap();
    assert!(page.snapshot(None, None).await.unwrap().contains("slowly"));

    click(&page, "button \"Ask\"").await.unwrap();
    assert_eq!(page.state().dialog.unwrap().message, "Sure?");
    let error = page.snapshot(None, None).await.unwrap_err();
    assert!(error.contains("browser_handle_dialog"), "{error}");
    page.answer(true, None).await.unwrap();
    assert!(page.wait(Some("true"), None, None).await.unwrap());
    assert!(page.answer(true, None).await.is_err());

    click(&page, "button \"Upload\"").await.unwrap();
    assert!(page.take_file_wish() && !page.take_file_wish());

    let half = Some(Duration::from_millis(500));
    assert!(!page.wait(Some("nowhere"), None, half).await.unwrap());
    click(&page, "button \"Cover\"").await.unwrap();
    let error = click(&page, "button \"Send\"").await.unwrap_err();
    assert!(error.contains("<div id=\"veil\"> covers it"), "{error}");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agents_page_goes_where_the_user_allows() {
    let mut rig = Rig::new().await;
    let page = rig.agent().await;
    page.go("http://refused.test/").await.unwrap();
    let blocked = page.take_blocked().unwrap();
    assert_eq!(
        (blocked.host.as_str(), blocked.is_frame),
        ("refused.test", false)
    );
    page.go(&rig.at("/away")).await.unwrap();
    assert_eq!(page.take_blocked().unwrap().host, "refused.test");
    page.go("http://localhost:1/").await.unwrap();
    assert_eq!(page.take_blocked().unwrap().host, "");
    // Nobody listens there any more.
    let port = {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    let error = page.go(&format!("http://localhost:{port}/")).await;
    let error = error.unwrap_err();
    assert!(
        error.contains(&format!("localhost:{port} refused")),
        "{error}"
    );
    let error = page.go(&rig.at("/file")).await.unwrap_err();
    assert!(error.contains("download"), "{error}");
    assert!(page.go("two words").await.is_err());

    page.go(&rig.at("/form")).await.unwrap();
    let old = find(&page, "link \"Next\"").await;
    click(&page, "link \"Out\"").await.unwrap();
    let blocked = page.take_blocked().unwrap();
    assert_eq!(
        (blocked.url.as_str(), blocked.is_frame),
        ("http://refused.test/x", false)
    );
    click(&page, "link \"Next\"").await.unwrap();
    assert_eq!(page.state().title, "Two");
    assert!(page.label(&old).unwrap_err().contains("newest snapshot"));
    page.back().await.unwrap();
    assert_eq!(page.state().title, "Form");
    rig.browser.agent("thread").close(&page);

    // The window hears of the tab, and that it's gone, but gets no use of it.
    let mut last = None;
    while let Ok(event) = rig.events.try_recv() {
        assert!(matches!(
            event,
            BrowserEvent::State { .. } | BrowserEvent::Opened { .. } | BrowserEvent::Closed { .. }
        ));
        last = Some(event);
    }
    assert!(matches!(last, Some(BrowserEvent::Closed { .. })));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agent_reaches_into_frames() {
    let rig = Rig::new().await;
    let page = rig.agent().await;
    page.go(&rig.at("/outer")).await.unwrap();
    let blocked = page.take_blocked().unwrap();
    assert!(blocked.is_frame, "{blocked:?}");
    page.wait(Some("press press"), None, None).await.unwrap();
    let all = page.snapshot(None, None).await.unwrap();
    // One in the page's own process, one two processes away.
    let press = |all: &str| {
        let refs = all.lines().filter(|line| line.contains("button \"Press\""));
        Vec::from_iter(refs.map(|line| {
            let (_, number) = line.split_once("[ref=").unwrap();
            number.trim_end_matches(']').to_string()
        }))
    };
    let found = press(&all);
    assert_eq!(found.len(), 2, "{all}");
    for target in found {
        let click = crate::browser::Click {
            button: 0,
            count: 1,
            modifiers: Default::default(),
        };
        page.click(&target, click).await.unwrap();
    }
    let all = page.snapshot(None, None).await.unwrap();
    assert_eq!(all.matches("button \"Hit\"").count(), 2, "{all}");
    let deep = all.rfind("textbox \"Word\"").unwrap();
    let (_, number) = all[deep..].split_once("[ref=").unwrap();
    let number = number.split_once(']').unwrap().0;
    page.fill(number, "far away", false, false).await.unwrap();
    assert!(page
        .snapshot(None, None)
        .await
        .unwrap()
        .contains(": far away"));
    let frame = find(&page, "iframe \"far\"").await;
    let part = page.snapshot(Some(&frame), None).await.unwrap();
    assert!(
        part.starts_with("- iframe \"far\"") && !part.contains("near"),
        "{part}"
    );
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agent_hears_what_the_page_says_and_asks_for() {
    let rig = Rig::new().await;
    let page = rig.agent().await;
    page.go(&rig.at("/noisy")).await.unwrap();
    page.until(PATIENCE, |agent, _| agent.said().len() >= 5)
        .await;
    let said = page.messages();
    let has = |level, text: &str| {
        said.iter()
            .any(|m| m.level == level && m.text.contains(text))
    };
    assert!(has(Level::Info, "hi 3 {a: 1} [x]"), "{said:#?}");
    assert!(has(Level::Warning, "careful"), "{said:#?}");
    assert!(has(Level::Error, "Error: broke"), "{said:#?}");
    assert!(has(Level::Error, "404"), "{said:#?}");
    let asked = page.requests();
    let missing = asked.iter().find(|r| r.url.ends_with("/missing")).unwrap();
    assert_eq!(missing.status.as_ref().unwrap().0, 404);
    assert!(!missing.is_static() && !missing.is_fine());
    assert!(asked[0].is_static() && asked[0].is_fine(), "{asked:#?}");

    // The next page starts anew. This one stops at once, for an answer.
    page.go(&rig.at("/alerts")).await.unwrap();
    assert!(page.messages().is_empty());
    assert_eq!(page.state().dialog.unwrap().message, "Welcome");
    page.answer(true, None).await.unwrap();
    assert!(page.snapshot(None, None).await.unwrap().contains("after"));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agent_sees_the_page_in_css_pixels() {
    let rig = Rig::new().await;
    // The user's own tab is on a screen with more of them.
    rig.open("t", "/two").await;
    let page = rig.agent().await;
    page.go(&rig.at("/tall")).await.unwrap();
    let picture = |bytes: &[u8]| image::load_from_memory(bytes).unwrap().into_rgb8();
    let seen = page.picture(None, false, false).await.unwrap();
    assert!(seen.starts_with(b"\x89PNG"));
    let seen = picture(&seen);
    assert_eq!(seen.dimensions(), (1280, 720));
    assert_eq!(seen.get_pixel(9, 700).0, [255, 0, 0]);
    let all = page.picture(None, true, true).await.unwrap();
    assert!(all.starts_with(b"\xff\xd8"));
    assert_eq!(picture(&all).height(), 2000);

    page.resize(400, 300, None);
    assert_eq!(page.status().unwrap().0, 200);
    let small = page.picture(None, false, false).await.unwrap();
    assert_eq!(picture(&small).dimensions(), (400, 300));
    page.scroll(0.0, 250.0).await.unwrap();
    let link = rig.browser.link(&page.tab_id).unwrap();
    let read = json!({ "expression": "[scrollY, innerWidth, Math.fround(devicePixelRatio).toFixed(3)]", "returnByValue": true });
    let read = link.call("Runtime.evaluate", read).await.unwrap();
    assert_eq!(read["result"]["value"], json!([250, 400, "1.000"]));

    page.go(&rig.at("/form")).await.unwrap();
    let send = find(&page, "button \"Deep\"").await;
    let one = page.picture(Some(&send), false, false).await.unwrap();
    let (width, height) = picture(&one).dimensions();
    assert!(width < 100 && height < 40, "{width}x{height}");
}
