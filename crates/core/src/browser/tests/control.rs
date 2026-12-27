//! The user watches an agent's page and takes it over, in a real browser.

use super::{tools::THREAD, *};
use crate::{browser::Control, thread_context::BackendKind};

const TAB: &str = "agent:thread";

impl Rig {
    async fn tool(&self, name: &str, args: Value) -> String {
        let said = self.answer(BackendKind::Acp, name, args).await;
        said.unwrap_or_else(|e| panic!("{name}: {e}")).text
    }

    fn shown(&self) -> Value {
        json!(self.browser.report(TAB))["agent"].take()
    }

    async fn becomes_shown(&self, field: &str, value: Value) {
        for _ in 0..100 {
            if self.shown()[field] == value {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("{field} isn't {value} in {}", self.shown());
    }

    async fn on_page(&self, expression: &str) -> Value {
        let link = self.browser.link(TAB).unwrap();
        let read = json!({ "expression": expression, "returnByValue": true });
        let mut read = link.call("Runtime.evaluate", read).await.unwrap();
        read["result"]["value"].take()
    }

    fn click_there(&self, x: f64, y: f64) {
        for (action, buttons) in [("move", 0), ("down", 1), ("up", 0)] {
            let event = json!({
                "type": "mouse", "action": action, "x": x, "y": y, "button": 0,
                "buttons": buttons, "clicks": 1,
                "modifiers": { "alt": false, "ctrl": false, "meta": false, "shift": false },
            });
            self.browser
                .input(TAB, serde_json::from_value(event).unwrap());
        }
    }
}

fn target(said: &str) -> String {
    let (_, rest) = said.split_once("button \"tap\" [ref=").unwrap();
    rest.split_once(']').unwrap().0.to_string()
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn the_user_takes_an_agents_page_over() {
    let mut rig = Rig::with_tools().await;
    let page = rig.browser.of_agent(THREAD);
    assert!(page.take_over().await.is_err());

    let url = rig.at("/device-wide");
    let said = rig.tool("browser_navigate", json!({ "url": url })).await;
    let target = target(&said);
    rig.browser.show(TAB, VIEW);
    // It keeps its own size, whatever the tab's.
    assert_eq!(rig.shown()["size"]["width"], 1280);
    let picture = rig.browser.next_frame(TAB, 0).await.unwrap();
    assert_eq!(pixels(&picture).0 as f32, 1280.0 * picture.scale);

    let click = json!({ "element": "The button", "target": target });
    rig.tool("browser_click", click.clone()).await;
    let action = rig.shown()["lastAction"].take();
    assert_eq!(action["text"], "Clicked button \"tap\"");
    assert_eq!(action["at"], json!([80.0, 120.0]));
    assert_eq!(rig.on_page("heard.length").await, 2);
    // The user only watches.
    rig.click_there(80.0, 120.0);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(rig.on_page("heard.length").await, 2);

    // What the agent had begun is finished first.
    let turn = page.turn().await;
    let taking = tokio::spawn({
        let page = page.clone();
        async move { page.take_over().await }
    });
    rig.becomes_shown("control", "taking".into()).await;
    drop(turn);
    taking.await.unwrap().unwrap();
    assert_eq!(rig.shown()["control"], "user");

    let (said, ()) = tokio::join!(rig.tool("browser_click", click), async {
        rig.becomes_shown("isWaiting", true.into()).await;
        rig.click_there(80.0, 120.0);
        for _ in 0..100 {
            if rig.on_page("heard.length").await == 4 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert_eq!(rig.on_page("heard.length").await, 4);
        page.hand_back();
    });
    // It isn't clicked again on a page the agent hasn't seen.
    assert!(said.contains("wasn't done") && said.contains("### Snapshot"));
    assert_eq!(rig.on_page("heard.length").await, 4);
    let shown = rig.shown();
    assert_eq!(shown["control"], json!(Control::Agent));
    assert_eq!(shown["isWaiting"], false);

    // Thought better of while the agent was busy, it's not taken.
    let turn = page.turn().await;
    let taking = tokio::spawn({
        let page = page.clone();
        async move { page.take_over().await }
    });
    rig.becomes_shown("control", "taking".into()).await;
    page.hand_back();
    drop(turn);
    taking.await.unwrap().unwrap();
    let said = rig.tool("browser_snapshot", json!({})).await;
    assert!(!said.contains("The user had the page"));

    // The page goes while the user has it: the agent's call goes on.
    page.take_over().await.unwrap();
    let (said, ()) = tokio::join!(rig.tool("browser_close", json!({})), async {
        rig.becomes_shown("isWaiting", true.into()).await;
        rig.browser.close(TAB);
    });
    assert_eq!(said, "No page was open.");
    let is_closed = |event: &BrowserEvent| {
        let is_it = matches!(event, BrowserEvent::Closed { tab_id } if tab_id == TAB);
        is_it.then_some(())
    };
    rig.event(is_closed).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agents_page_is_touched_only_by_the_user() {
    let rig = Rig::with_tools().await;
    let page = rig.browser.of_agent(THREAD);
    rig.tool("browser_resize", json!({ "device": "Pixel 9" }))
        .await;
    let url = rig.at("/device");
    let said = rig.tool("browser_navigate", json!({ "url": url })).await;
    rig.browser.show(TAB, VIEW);
    let click = json!({ "element": "The button", "target": target(&said) });
    rig.tool("browser_click", click).await;
    assert_eq!(rig.on_page("heard.join()").await, "mousemove,click");
    page.take_over().await.unwrap();
    rig.on_page("heard = []").await;
    rig.click_there(80.0, 120.0);
    for _ in 0..100 {
        if rig.on_page("heard.length").await == 4 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let heard = rig.on_page("heard.join()").await;
    assert_eq!(heard, "touchstart,touchend,mousemove,click");

    // The user may give it another size, for the agent too.
    let view = View {
        width: 500,
        height: 400,
        emulated: None,
        ..VIEW
    };
    rig.browser.show(TAB, view);
    page.hand_back();
    assert_eq!(rig.shown()["size"]["width"], 500);
    assert_eq!(rig.shown()["size"]["device"], Value::Null);
}
