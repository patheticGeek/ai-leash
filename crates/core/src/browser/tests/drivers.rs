//! Which tab an agent uses, in a real browser.

use super::{tools::THREAD, *};
use crate::{thread_context::BackendKind, tools::execute_tool};

const OTHER: &str = "other";

impl Rig {
    async fn tabs(&self, args: Value) -> String {
        self.tool("browser_tabs", args).await
    }

    /// One of another thread's agent.
    async fn others(&self, name: &str, args: Value) -> Result<String, String> {
        let ctx = &self.context.ctx;
        let backend: Arc<dyn crate::backend::Backend> =
            Arc::new(ctx.state.backends.lock().unwrap().default_native());
        let output = execute_tool(
            ctx,
            BackendKind::Acp,
            OTHER,
            OTHER,
            None,
            &backend,
            name,
            &args,
        );
        Ok(output.await?.text)
    }

    fn folder(&self) -> &str {
        self._data.path().to_str().unwrap()
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agent_lists_opens_and_closes_tabs() {
    let mut rig = Rig::with_a_tab("/noisy").await;
    crate::db::create_thread(rig.context.ctx.db(), OTHER, rig.folder(), None);
    crate::db::create_thread(rig.context.ctx.db(), "elsewhere", "/", None);
    rig.beside(&[
        ("o", OTHER, true),
        ("t", THREAD, true),
        ("far", "elsewhere", true),
    ]);
    let site = rig.site.clone();
    let said = rig.tabs(json!({ "action": "list" })).await;
    let listed = format!(
        "### Open tabs\n- 0: [Noisy]({site}/noisy) (in front)\n- 1: No page (beside another thread)"
    );
    assert_eq!(said, listed);

    // It sees what went wrong before it came.
    let said = rig.tabs(json!({ "action": "select", "index": 0 })).await;
    assert!(said.contains("- 0: (current) [Noisy]"), "{said}");
    let said = rig.tool("browser_console_messages", json!({})).await;
    assert!(said.contains("Error: broke") && !said.contains("in front"));

    let url = rig.at("/two");
    let said = rig.tabs(json!({ "action": "new", "url": url })).await;
    assert!(said.contains("(current) [Two]") && said.contains("### Snapshot"));
    // The window hears where to put it. The user has theirs to themselves.
    // It knows by then that an agent uses it, and leaves the keyboard alone.
    let used = |event: &BrowserEvent| match event {
        BrowserEvent::State { state } if state.tab_id != "t" => Some(state.agent.is_some()),
        BrowserEvent::Opened { .. } => Some(false),
        _ => None,
    };
    assert!(rig.event(used).await);
    let opened = |event: &BrowserEvent| match event {
        BrowserEvent::Opened {
            tab_id, thread_id, ..
        } => Some((tab_id.clone(), thread_id.clone())),
        _ => None,
    };
    let (new, thread) = rig.event(opened).await;
    assert_eq!(thread, THREAD);
    assert_eq!(rig.shown(), Value::Null);
    // It opens as big as any tab, and is no less there before the window says so.
    rig.browser.show(&new, VIEW);
    rig.beside(&[("t", THREAD, false), ("o", OTHER, true)]);
    let said = rig.tabs(json!({ "action": "list" })).await;
    assert_eq!(said.lines().count(), 4, "{said}");
    rig.beside(&[("t", THREAD, false), (&new, THREAD, true)]);

    // The number is the one it had in the list the agent was given.
    rig.tabs(json!({ "action": "list" })).await;
    rig.beside(&[(&new, THREAD, true), ("t", THREAD, false)]);
    let said = rig.tabs(json!({ "action": "select", "index": 1 })).await;
    assert!(said.contains("- Page Title: Two"), "{said}");
    let said = rig.tool("browser_close", json!({})).await;
    assert!(said.contains("Closed the tab.") && !said.contains("Two"));
    let closed = |event: &BrowserEvent| match event {
        BrowserEvent::Closed { tab_id } => Some(tab_id.clone()),
        _ => None,
    };
    assert_eq!(rig.event(closed).await, new);
    let gone = json!({ "action": "select", "index": 7 });
    let said = rig.answer(BackendKind::Acp, "browser_tabs", gone).await;
    assert!(said.unwrap_err().contains("no tab 7"));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn a_tab_is_used_by_one_agent_at_a_time() {
    let rig = Rig::with_a_tab("/form").await;
    crate::db::create_thread(rig.context.ctx.db(), OTHER, rig.folder(), None);
    rig.runs(OTHER);
    // Clicking what it has never seen isn't done.
    let press = json!({ "key": "Enter" });
    let said = rig.tool("browser_press_key", press.clone()).await;
    assert!(said.contains("You hadn't seen this page yet"), "{said}");

    let select = json!({ "action": "select", "index": 0 });
    let said = rig.others("browser_tabs", json!({ "action": "list" }));
    assert!(said.await.unwrap().contains("used by another agent"));
    let error = rig.others("browser_tabs", select.clone()).await;
    assert!(error.unwrap_err().contains("Another agent is using"));

    crate::browser::rest(&rig.context.ctx.state, THREAD);
    let said = rig.others("browser_tabs", select).await.unwrap();
    assert!(said.contains("### Snapshot"), "{said}");
    assert_eq!(rig.shown()["threadId"], OTHER);
    let said = rig.answer(BackendKind::Acp, "browser_press_key", press);
    assert!(said.await.unwrap_err().contains("Another agent is using"));

    // Its tab goes while it waits for something there.
    let waits = rig.others("browser_wait_for", json!({ "text": "nowhere", "time": 20 }));
    let (said, ()) = tokio::join!(waits, async {
        tokio::time::sleep(Duration::from_millis(500)).await;
        rig.browser.close("t");
    });
    assert!(said.unwrap_err().contains("closed while you were using it"));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn an_agent_goes_on_where_the_window_left_off() {
    let rig = Rig::with_tools().await;
    // After a restart the window has the address, and the browser no page.
    rig.browser.set_tabs(vec![WindowTab {
        tab_id: "t".into(),
        thread_id: THREAD.into(),
        url: rig.at("/two"),
        title: "Two".into(),
        is_in_front: true,
        ..WindowTab::default()
    }]);
    let said = rig.tool("browser_snapshot", json!({})).await;
    assert!(said.contains("- Page Title: Two") && said.contains("### Snapshot"));
    // No turn runs, so it's let go at once.
    assert_eq!(rig.shown(), Value::Null);

    // Without a tab in front, it gets one of its own.
    let rig = Rig::with_tools().await;
    let url = rig.at("/two");
    let said = rig.tool("browser_navigate", json!({ "url": url })).await;
    assert!(said.contains("this is a new one") && said.contains("- Page Title: Two"));
}
