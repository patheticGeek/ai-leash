//! The user watches an agent in a tab and takes it over, in a real browser.

use super::{tools::THREAD, *};
use crate::{browser::AgentTabs, thread_context::BackendKind};

impl Rig {
    /// The user's tab "t", in front beside a thread whose agent is at work.
    pub(super) async fn with_a_tab(path: &str) -> Self {
        let rig = Self::with_tools().await;
        rig.runs(THREAD);
        rig.beside(&[("t", THREAD, true)]);
        rig.open_painted(path).await;
        rig
    }

    pub(super) fn runs(&self, thread_id: &str) {
        let generating = &self.context.ctx.state.generating;
        generating.lock().unwrap().insert(thread_id.into());
    }

    pub(super) async fn tool(&self, name: &str, args: Value) -> String {
        let said = self.answer(BackendKind::Acp, name, args).await;
        said.unwrap_or_else(|e| panic!("{name}: {e}")).text
    }

    pub(super) fn shown(&self) -> Value {
        json!(self.browser.report("t"))["agent"].take()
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

    fn agents(&self) -> AgentTabs {
        self.browser.agent(THREAD)
    }

    /// The user presses Take over.
    fn takes(&self) -> tokio::task::JoinHandle<()> {
        let browser = self.browser.clone();
        tokio::spawn(async move { browser.take_over("t").await })
    }
}

fn target(said: &str) -> String {
    let (_, rest) = said.split_once("button \"tap\" [ref=").unwrap();
    rest.split_once(']').unwrap().0.to_string()
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn the_user_takes_over_a_tab_an_agent_uses() {
    let rig = Rig::with_a_tab("/device-wide").await;
    // Nobody uses it, so there's nothing to take.
    rig.takes().await.unwrap();
    assert_eq!(rig.shown(), Value::Null);

    let said = rig.tool("browser_snapshot", json!({})).await;
    assert!(said.contains("the user has in front"), "{said}");
    assert!(said.contains("- Page Size: 640 by 480"), "{said}");
    let shown = rig.shown();
    assert_eq!(
        (&shown["control"], &shown["threadId"]),
        (&"agent".into(), &THREAD.into())
    );
    let click = json!({ "element": "The button", "target": target(&said) });
    rig.tool("browser_click", click.clone()).await;
    let action = rig.shown()["lastAction"].take();
    assert_eq!(action["text"], "Clicked button \"tap\"");
    assert_eq!(action["at"], json!([80.0, 120.0]));
    assert_eq!(rig.read("heard.length").await, 2);
    // The user only watches.
    rig.click(80.0, 120.0);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(rig.read("heard.length").await, 2);
    assert!(rig.browser.for_user("t").is_err());

    // What the agent had begun is finished first.
    let turn = rig.agents().turn().await;
    let taking = rig.takes();
    rig.becomes_shown("control", "taking".into()).await;
    drop(turn);
    taking.await.unwrap();
    assert_eq!(rig.shown()["control"], "user");

    let (said, ()) = tokio::join!(rig.tool("browser_click", click), async {
        rig.becomes_shown("isWaiting", true.into()).await;
        rig.click(80.0, 120.0);
        rig.becomes("heard.length", 4.into()).await;
        rig.browser.hand_back("t");
    });
    // It isn't clicked again on a page the agent hasn't seen.
    assert!(said.contains("handed it back to you, so this wasn't done"));
    assert!(said.contains("### Snapshot") && !said.contains("The user used"));
    assert_eq!(rig.read("heard.length").await, 4);
    let shown = rig.shown();
    assert_eq!(shown["control"], "agent");
    assert_eq!(shown["isWaiting"], false);

    // Thought better of while the agent was busy, it's not taken.
    let turn = rig.agents().turn().await;
    let taking = rig.takes();
    rig.becomes_shown("control", "taking".into()).await;
    rig.browser.hand_back("t");
    drop(turn);
    taking.await.unwrap();
    let said = rig.tool("browser_snapshot", json!({})).await;
    assert!(!said.contains("The user"), "{said}");

    // It's told once, by a call that waited or by the next one. A list of the
    // tabs doesn't show it the page, so the call after that says it too.
    rig.takes().await.unwrap();
    let list = json!({ "action": "list" });
    let (said, ()) = tokio::join!(rig.tool("browser_tabs", list), async {
        rig.becomes_shown("isWaiting", true.into()).await;
        rig.click(80.0, 120.0);
        rig.browser.hand_back("t");
    });
    let told = "has handed it back to you: carry on";
    assert!(said.contains(told) && said.contains("### Open tabs"));
    let said = rig.tool("browser_snapshot", json!({})).await;
    assert!(said.contains(told) && said.contains("### Snapshot"));
    assert!(!said.contains("The user used"), "{said}");
    let said = rig.tool("browser_snapshot", json!({})).await;
    assert!(!said.contains("The user"), "{said}");

    // The user closes it while they have it: the agent's call hears so, once.
    rig.takes().await.unwrap();
    let (said, ()) = tokio::join!(
        rig.answer(BackendKind::Acp, "browser_snapshot", json!({})),
        async {
            rig.becomes_shown("isWaiting", true.into()).await;
            rig.browser.close("t");
        }
    );
    assert!(said.unwrap_err().contains("was closed"));
    let next = rig.answer(BackendKind::Acp, "browser_snapshot", json!({}));
    let said = next.await.unwrap_err();
    assert!(said.contains("this is a new one"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn a_tab_is_the_users_again_when_the_agents_turn_ends() {
    let rig = Rig::with_a_tab("/device-wide").await;
    let said = rig.tool("browser_snapshot", json!({})).await;
    let click = json!({ "element": "The button", "target": target(&said) });
    crate::browser::rest(&rig.context.ctx.state, THREAD);
    assert_eq!(rig.shown(), Value::Null);
    rig.click(80.0, 120.0);
    rig.becomes("heard.length", 2.into()).await;

    // The next turn goes on with it, but not with what the user has changed.
    let said = rig.tool("browser_click", click.clone()).await;
    assert!(said.contains("The user used the page") && said.contains("wasn't done"));
    assert!(!said.contains("in front") && !said.contains("handed"));
    rig.tool("browser_click", click).await;
    assert_eq!(rig.read("heard.length").await, 4);
    // It ends while the user has the tab.
    rig.takes().await.unwrap();
    crate::browser::rest(&rig.context.ctx.state, THREAD);
    assert_eq!(rig.shown(), Value::Null);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn a_page_on_a_phone_is_touched_only_by_the_user() {
    let mut rig = Rig::with_a_tab("/two").await;
    rig.tool("browser_resize", json!({ "device": "Pixel 9" }))
        .await;
    // The window keeps the size, and shows the tab in it.
    let sized = |event: &BrowserEvent| match event {
        BrowserEvent::Sized { tab_id, size } if tab_id == "t" => Some(size.clone()),
        _ => None,
    };
    let size = rig.event(sized).await;
    assert_eq!((size.device, size.width), (Some("Pixel 9"), 412));
    let url = rig.at("/device");
    let said = rig.tool("browser_navigate", json!({ "url": url })).await;
    assert!(
        said.contains("- Page Size: 412 by 924 on Pixel 9"),
        "{said}"
    );
    let click = json!({ "element": "The button", "target": target(&said) });
    rig.tool("browser_click", click).await;
    assert_eq!(rig.read("heard.join()").await, "mousemove,click");
    rig.takes().await.unwrap();
    rig.read("heard = []").await;
    rig.click(80.0, 120.0);
    let touched = "touchstart,touchend,mousemove,click";
    rig.becomes("heard.join()", touched.into()).await;

    // The user may give it another size, for the agent too.
    rig.browser.show("t", VIEW);
    rig.browser.hand_back("t");
    let said = rig.tool("browser_snapshot", json!({})).await;
    assert!(said.contains("- Page Size: 640 by 480\n"), "{said}");
}
