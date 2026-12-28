//! The agent's tools (`tools::browser_tools`), in a real browser, with a user
//! who answers.

use super::*;
use crate::{
    prompts::answer_permission,
    thread_context::BackendKind,
    tools::{execute_tool, ToolOutput},
};
use ai_leash_protocol::prompts::{PermissionKind, PermissionRequest, Prompt};

pub(super) const THREAD: &str = "thread";

/// How the user answers.
#[derive(Clone, Copy)]
enum Say {
    Yes,
    Always,
    No,
}

impl Rig {
    pub(super) async fn with_tools() -> Self {
        let rig = Self::new().await;
        let _ = rig.context.ctx.state.browser.set(rig.browser.clone());
        let folder = rig._data.path().to_str().unwrap();
        crate::db::create_thread(rig.context.ctx.db(), THREAD, folder, None);
        rig
    }

    /// What the window says of its tabs: each with its thread, and whether it's
    /// in front there.
    pub(super) fn beside(&self, tabs: &[(&str, &str, bool)]) {
        let tab = |(tab_id, thread_id, is_in_front): &(&str, &str, bool)| WindowTab {
            tab_id: tab_id.to_string(),
            thread_id: thread_id.to_string(),
            url: String::new(),
            title: String::new(),
            is_in_front: *is_in_front,
            is_new: false,
        };
        self.browser.set_tabs(tabs.iter().map(tab).collect());
    }

    async fn call(&self, caller: BackendKind, name: &str, args: Value) -> ToolOutput {
        let output = self.answer(caller, name, args).await;
        output.unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    pub(super) async fn answer(
        &self,
        caller: BackendKind,
        name: &str,
        args: Value,
    ) -> Result<ToolOutput, String> {
        let ctx = &self.context.ctx;
        let backend: Arc<dyn crate::backend::Backend> =
            Arc::new(ctx.state.backends.lock().unwrap().default_native());
        let output = execute_tool(ctx, caller, THREAD, None, &backend, name, &args);
        timeout(PATIENCE, output).await.expect("it never ended")
    }

    /// `call`, with the prompts it shows answered in turn. Those are given
    /// back, and there have to be as many.
    async fn asked(
        &self,
        caller: BackendKind,
        name: &str,
        args: Value,
        says: &[Say],
    ) -> (String, Vec<PermissionRequest>) {
        let ctx = &self.context.ctx;
        let mut seen = Vec::new();
        let answers = async {
            for say in says {
                let request = loop {
                    if let Some(Prompt::Permission { request }) = ctx.state.prompts.list().pop() {
                        break request;
                    }
                    tokio::time::sleep(Duration::from_millis(5)).await;
                };
                let (is_yes, is_always) = match say {
                    Say::Yes => (true, false),
                    Say::Always => (true, true),
                    Say::No => (false, false),
                };
                answer_permission(ctx, &request.id, is_yes, is_always, None).unwrap();
                seen.push(request);
            }
        };
        let (output, ()) = tokio::join!(self.answer(caller, name, args), answers);
        (output.map_or_else(|e| e, |output| output.text), seen)
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn an_agents_tools_ask_for_a_site_that_isnt_allowed() {
    let rig = Rig::with_tools().await;
    // There's no such site, so an allowed one can't be found.
    let address = "http://refused.test/two";
    let go = |says| {
        let args = json!({ "url": address });
        rig.asked(BackendKind::Acp, "browser_navigate", args, says)
    };

    let (said, seen) = go(&[Say::No]).await;
    assert!(said.contains("didn't allow refused.test"), "{said}");
    assert!(seen[0].kind == PermissionKind::Site && seen[0].can_always_allow);
    assert_eq!(
        (&*seen[0].title, &*seen[0].detail),
        ("Open refused.test", address)
    );

    // Allowed once, it isn't on the list, and another thread still has to ask.
    let (said, _) = go(&[Say::Yes]).await;
    assert!(said.contains("couldn't be found"), "{said}");
    let sites = || {
        let preferences = rig.context.ctx.state.device_preferences.lock().unwrap();
        preferences.browser_allowed_sites.clone()
    };
    assert!(sites().is_empty());

    rig.call(BackendKind::Acp, "browser_close", json!({})).await;
    go(&[Say::Always]).await;
    assert_eq!(sites(), ["refused.test"]);
    let (said, _) = go(&[]).await;
    assert!(said.contains("couldn't be found"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a Chromium-family browser"]
async fn ask_first_asks_before_an_agent_acts_on_a_page() {
    let rig = Rig::with_tools().await;
    let native = |name: &'static str, args, says| rig.asked(BackendKind::Native, name, args, says);
    let url = rig.at("/form");

    let (said, _) = native("browser_navigate", json!({ "url": url }), &[Say::No]).await;
    assert!(said.contains("denied"), "{said}");
    let (said, _) = native("browser_navigate", json!({ "url": url }), &[Say::Yes]).await;
    assert!(said.contains("- Page Title: Form"), "{said}");
    let reference = |line: &str| {
        let line = said.lines().find(|shown| shown.contains(line)).unwrap();
        let (_, rest) = line.split_once("[ref=").unwrap();
        rest.split_once(']').unwrap().0.to_string()
    };

    let name = json!({ "target": reference("textbox \"Name\""), "text": "Ada", "submit": true });
    let (said, seen) = native("browser_type", name.clone(), &[Say::Yes]).await;
    assert!(said.contains("Hello Ada, s"), "{said}");
    assert_eq!(seen[0].title, "Type into textbox \"Name\" on localhost");
    assert_eq!(seen[0].detail, "Ada");
    assert!(seen[0].kind == PermissionKind::Acp && !seen[0].can_always_allow);

    // Reading it doesn't ask, and neither does any of it for an agent that
    // asked by itself, or at Auto-review.
    native("browser_snapshot", json!({}), &[]).await;
    rig.asked(BackendKind::Acp, "browser_type", name.clone(), &[])
        .await;
    let levels = &rig.context.ctx.state.permission_levels;
    let level = crate::tools::PermissionLevel::AutoReview;
    levels.lock().unwrap().insert(THREAD.into(), level);
    native("browser_type", name, &[]).await;

    // The picture is one the model can be sent.
    let shot = rig.call(BackendKind::Native, "browser_take_screenshot", json!({}));
    let shot = shot.await;
    let (_, mime) = crate::attachments::fit_image(shot.images[0].clone()).unwrap();
    assert_eq!(mime, "image/png");

    // Its own tab it may close, but one of the user's is theirs to give up.
    levels.lock().unwrap().clear();
    native("browser_close", json!({}), &[]).await;
    rig.beside(&[("t", THREAD, true)]);
    rig.open("t", "/two").await;
    native("browser_snapshot", json!({}), &[]).await;
    let (said, seen) = native("browser_close", json!({}), &[Say::No]).await;
    assert!(said.contains("denied"), "{said}");
    assert_eq!(seen[0].title, "Close the Browser tab Two");
    // Nor does a page open by way of a new tab.
    let new = json!({ "action": "new", "url": url });
    let (said, _) = native("browser_tabs", new, &[Say::No]).await;
    assert!(said.contains("denied"), "{said}");
    let said = rig.call(
        BackendKind::Native,
        "browser_tabs",
        json!({ "action": "list" }),
    );
    assert_eq!(said.await.text.lines().count(), 2);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a browser"]
async fn a_page_goes_on_a_device_by_name() {
    let rig = Rig::with_tools().await;
    let caller = BackendKind::Native;
    let resize = async |args: Value| {
        let output = rig.answer(caller, "browser_resize", args).await;
        output.map(|output| output.text)
    };
    let said = resize(json!({ "device": "iphone 16" })).await.unwrap();
    assert!(said.contains("393 by 852") && said.contains("iPhone 16"));
    assert!(said.contains("open the address again"));
    let turned = json!({ "device": "iPhone 16", "width": 852, "height": 393 });
    let said = resize(turned).await.unwrap();
    assert!(said.contains("852 by 393") && !said.contains("again"));
    let said = resize(json!({ "width": 800, "height": 600 })).await;
    assert!(said.unwrap().contains("again"));
    let unknown = resize(json!({ "device": "Nokia 3310" })).await;
    assert!(unknown.unwrap_err().contains("Pixel 9"));
    assert!(resize(json!({ "width": 800 })).await.is_err());
}
