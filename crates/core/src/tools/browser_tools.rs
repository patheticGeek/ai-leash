//! The agent's browser: tools to open a page, read it and act on it
//! (`browser::AgentPage`). Names, arguments and answers follow Playwright MCP
//! (0.0.88), which agents know; what it has beyond these (tabs, uploads,
//! scripts, traces) isn't here.
//!
//! The user keeps which sites open (`browser_sites`). One that isn't allowed is
//! asked for here, whoever calls and at any permission level: the list isn't
//! the agent's to pass by.

use super::{
    permissions::{ask_for_site, SiteAnswer},
    request_permission, truncate, PermissionKind, ToolOutput, MAX_TOOL_OUTPUT,
};
use crate::{
    app_context::AppContext,
    browser::{device, devices, held, AgentPage, Blocked, Click, Device, Level, MODIFIERS, SIZES},
    thread_context::BackendKind,
};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::{fmt::Write as _, time::Duration};

/// The names of every browser tool.
pub(crate) const BROWSER_TOOLS: &[&str] = &[
    "browser_navigate",
    "browser_navigate_back",
    "browser_snapshot",
    "browser_click",
    "browser_hover",
    "browser_type",
    "browser_press_key",
    "browser_select_option",
    "browser_mouse_wheel",
    "browser_handle_dialog",
    "browser_wait_for",
    "browser_take_screenshot",
    "browser_console_messages",
    "browser_network_requests",
    "browser_resize",
    "browser_close",
];

/// The longest a wait may take: Playwright MCP's `maxWaitSeconds`.
const LONGEST_WAIT: f64 = 30.0;

pub(crate) fn browser_defs() -> Vec<Value> {
    let element = json!({ "type": "string", "description": "What the element is, in a few words the user can read" });
    let target = json!({ "type": "string", "description": "The element's ref from the page's snapshot, such as \"e5\"" });
    let def = |name: &str, description: &str, properties: Value, required: &[&str]| {
        json!({
            "name": name, "description": description,
            "parameters": { "type": "object", "properties": properties, "required": required },
        })
    };
    let common = devices().iter().filter(|device| device.is_common);
    let common = Vec::from_iter(common.map(|device| device.name.as_str())).join(", ");
    let devices = format!("One of Chrome DevTools' devices, with its size, touch and user agent: {common}, or another of its list. Give its `width` and `height` too to turn it on its side. Without it the page is on a computer again.");
    vec![
        def(
            "browser_navigate",
            "Open an address in this thread's own browser page, and get a snapshot of it. Use it to look at and try out web pages, such as the app you're working on at localhost:3000. The user is asked before a site opens that they haven't allowed.",
            json!({ "url": { "type": "string", "description": "The address to open" } }),
            &["url"],
        ),
        def(
            "browser_navigate_back",
            "Go back to the page before this one.",
            json!({}),
            &[],
        ),
        def(
            "browser_snapshot",
            "Read the open page as text: every element's role, name and state, with a ref to act on it by. Better than a screenshot for finding things and acting on them.",
            json!({
                "target": { "type": "string", "description": "Only what's in the element with this ref" },
                "depth": { "type": "integer", "description": "Only so many levels of elements" }
            }),
            &[],
        ),
        def(
            "browser_click",
            "Click an element of the page.",
            json!({
                "element": element, "target": target,
                "doubleClick": { "type": "boolean", "description": "Click twice" },
                "button": { "type": "string", "enum": ["left", "right", "middle"], "description": "Defaults to left" },
                "modifiers": { "type": "array", "items": { "type": "string", "enum": MODIFIERS }, "description": "Keys to hold" }
            }),
            &["target"],
        ),
        def(
            "browser_hover",
            "Move the pointer over an element of the page.",
            json!({ "element": element, "target": target }),
            &["target"],
        ),
        def(
            "browser_type",
            "Put text in a field of the page, in place of what's there.",
            json!({
                "element": element, "target": target,
                "text": { "type": "string", "description": "The text. A date field takes 2026-01-31" },
                "submit": { "type": "boolean", "description": "Press Enter after it" },
                "slowly": { "type": "boolean", "description": "Type it key by key after what's there, for a page that listens to keys" }
            }),
            &["target", "text"],
        ),
        def(
            "browser_press_key",
            "Press a key in the page, wherever its focus is.",
            json!({ "key": { "type": "string", "description": "Such as Enter, Escape, ArrowDown, a, Shift+Tab or Control+A" } }),
            &["key"],
        ),
        def(
            "browser_select_option",
            "Choose in a dropdown (a combobox whose snapshot lists its options).",
            json!({
                "element": element, "target": target,
                "values": { "type": "array", "items": { "type": "string" }, "description": "The option's name or value; several where it takes them" }
            }),
            &["target", "values"],
        ),
        def(
            "browser_mouse_wheel",
            "Scroll what's under the pointer. Clicking and typing scroll to their element by themselves.",
            json!({
                "deltaX": { "type": "number", "description": "Pixels to the right" },
                "deltaY": { "type": "number", "description": "Pixels down" }
            }),
            &[],
        ),
        def(
            "browser_handle_dialog",
            "Answer what the page asks in a dialog (alert, confirm, prompt).",
            json!({
                "accept": { "type": "boolean", "description": "OK rather than Cancel" },
                "promptText": { "type": "string", "description": "What to enter in a prompt" }
            }),
            &["accept"],
        ),
        def(
            "browser_wait_for",
            "Wait until the page shows a text or no longer shows one, or for a time.",
            json!({
                "time": { "type": "number", "description": "Seconds, at most 30. With a text, how long to wait for it (5 if left out)" },
                "text": { "type": "string", "description": "The text to wait for" },
                "textGone": { "type": "string", "description": "The text to wait for to go" }
            }),
            &[],
        ),
        def(
            "browser_take_screenshot",
            "Take a picture of the open page, to see how it looks. To act on it, use browser_snapshot.",
            json!({
                "element": element,
                "target": { "type": "string", "description": "Only the element with this ref" },
                "fullPage": { "type": "boolean", "description": "All of the page rather than the part that shows" },
                "type": { "type": "string", "enum": ["png", "jpeg"], "description": "Defaults to png" }
            }),
            &[],
        ),
        def(
            "browser_console_messages",
            "What the open page wrote to its console, with its errors and what failed to load.",
            json!({ "level": { "type": "string", "enum": ["error", "warning", "info", "debug"], "description": "This level and the worse ones. Defaults to info" } }),
            &[],
        ),
        def(
            "browser_network_requests",
            "The requests the open page made, with their status.",
            json!({
                "static": { "type": "boolean", "description": "Also the page's own files that loaded well (scripts, styles, images)" },
                "filter": { "type": "string", "description": "Only addresses that match this regular expression" }
            }),
            &[],
        ),
        def(
            "browser_resize",
            "Give the page another size, in CSS pixels, or make it be on a phone or another device. It starts at 1280 by 720.",
            json!({
                "device": { "type": "string", "description": devices },
                "width": { "type": "integer", "minimum": SIZES.start(), "maximum": SIZES.end() },
                "height": { "type": "integer", "minimum": SIZES.start(), "maximum": SIZES.end() }
            }),
            &[],
        ),
        def(
            "browser_close",
            "Close the page when you're done with it.",
            json!({}),
            &[],
        ),
    ]
}

fn read<T: DeserializeOwned>(args: &Value) -> Result<T, String> {
    let args = if args.is_null() {
        json!({})
    } else {
        args.clone()
    };
    serde_json::from_value(args).map_err(|e| format!("The arguments aren't right: {e}"))
}

#[derive(Deserialize)]
struct Navigate {
    url: String,
}

#[derive(Deserialize)]
struct Part {
    target: Option<String>,
    depth: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClickOn {
    target: String,
    #[serde(default)]
    double_click: bool,
    #[serde(default)]
    button: Button,
    #[serde(default)]
    modifiers: Vec<String>,
}

/// As `MouseEvent.button` counts them.
#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Button {
    #[default]
    Left,
    Middle,
    Right,
}

#[derive(Deserialize)]
struct Target {
    target: String,
}

#[derive(Deserialize)]
struct Type {
    target: String,
    text: String,
    #[serde(default)]
    submit: bool,
    #[serde(default)]
    slowly: bool,
}

#[derive(Deserialize)]
struct Press {
    key: String,
}

#[derive(Deserialize)]
struct Select {
    target: String,
    values: Vec<String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Scroll {
    delta_x: f64,
    delta_y: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reply {
    accept: bool,
    prompt_text: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Wait {
    time: Option<f64>,
    text: Option<String>,
    text_gone: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Shot {
    target: Option<String>,
    #[serde(default)]
    full_page: bool,
    r#type: Option<String>,
}

#[derive(Deserialize)]
struct Messages {
    level: Option<String>,
}

#[derive(Deserialize)]
struct Requests {
    #[serde(default)]
    r#static: bool,
    filter: Option<String>,
}

#[derive(Deserialize)]
struct Resize {
    device: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
}

fn known_device(name: &str) -> Result<&'static Device, String> {
    device(name).ok_or_else(|| {
        let names = devices().iter().map(|device| device.name.as_str());
        let names = Vec::from_iter(names).join(", ");
        format!("There's no device \"{name}\". These are: {names}.")
    })
}

/// One call: who makes it, and the page it's about.
struct Call<'a> {
    ctx: &'a AppContext,
    caller: BackendKind,
    thread_id: &'a str,
    page: AgentPage,
}

pub(crate) async fn execute(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    name: &str,
    args: &Value,
) -> Result<ToolOutput, String> {
    let browsers = ctx.state.browsers.get();
    let page = browsers
        .ok_or("There's no browser in this AI Leash.")?
        .agents
        .of_agent(thread_id);
    // While the user has the page this waits, whatever the call is.
    let _turn = page.turn().await;
    let was_used = page.was_used();
    let call = Call {
        ctx,
        caller,
        thread_id,
        page,
    };
    if was_used && ACTS.contains(&name) {
        // What it was meant for may be gone, or done by the user.
        return Ok(truncate(call.arrive(Some(NOT_DONE)).await?).into());
    }
    let mut output = call.run(name, args).await?;
    if was_used {
        output.text = format!("{WAS_USED}\n\n{}", output.text);
    }
    Ok(output)
}

const WAS_USED: &str = "The user had the page meanwhile, and gave it back as it is now.";
const NOT_DONE: &str = "The user had the page meanwhile, and gave it back as it is now. So this wasn't done: look at the page, and do it if it's still needed.";

/// What's done to the page as the agent last saw it.
const ACTS: &[&str] = &[
    "browser_navigate_back",
    "browser_click",
    "browser_hover",
    "browser_type",
    "browser_press_key",
    "browser_select_option",
    "browser_mouse_wheel",
    "browser_handle_dialog",
];

const DENIED: &str = "The user denied permission for this.";

fn or_none(lines: Vec<String>, none: &str) -> String {
    match lines.is_empty() {
        true => none.into(),
        false => lines.join("\n"),
    }
}

fn snapshot(shown: &str) -> String {
    // The end is cut off then (`truncate`).
    let how = match shown.len() > MAX_TOOL_OUTPUT {
        true => "It's long. To read the rest, pass the ref of the part it's in to browser_snapshot as `target`, or see the top levels with `depth`.\n",
        false => "",
    };
    format!("### Snapshot\n{how}{shown}")
}

impl Call<'_> {
    async fn run(&self, name: &str, args: &Value) -> Result<ToolOutput, String> {
        let page = &self.page;
        let text = match name {
            "browser_navigate" => {
                let Navigate { url } = read(args)?;
                // A site that isn't allowed is asked for anyway.
                if page.may_go(&url) && !self.may("Open a page".into(), url.clone()).await {
                    return Ok(DENIED.into());
                }
                page.go(&url).await?;
                self.arrive(None).await?
            }
            "browser_navigate_back" => {
                if !self.may(self.on_page("Go back"), String::new()).await {
                    return Ok(DENIED.into());
                }
                page.back().await?;
                page.show("Went back".into(), None);
                self.arrive(None).await?
            }
            "browser_snapshot" => {
                let Part { target, depth } = read(args)?;
                let shown = page.snapshot(target.as_deref(), depth).await?;
                page.show("Read the page".into(), None);
                format!("{}\n\n{}", self.about(), snapshot(&shown))
            }
            "browser_click" => {
                let click: ClickOn = read(args)?;
                let title = format!("Click {}", page.label(&click.target)?);
                if !self.may(self.on_page(&title), String::new()).await {
                    return Ok(DENIED.into());
                }
                let how = Click {
                    button: click.button as u8,
                    count: if click.double_click { 2 } else { 1 },
                    modifiers: held(&click.modifiers)?,
                };
                page.click(&click.target, how).await?;
                self.arrive(None).await?
            }
            "browser_hover" => {
                let Target { target } = read(args)?;
                page.hover(&target).await?;
                self.arrive(None).await?
            }
            "browser_type" => {
                let typed: Type = read(args)?;
                let title = format!("Type into {}", page.label(&typed.target)?);
                if !self.may(self.on_page(&title), typed.text.clone()).await {
                    return Ok(DENIED.into());
                }
                page.fill(&typed.target, &typed.text, typed.slowly, typed.submit)
                    .await?;
                self.arrive(None).await?
            }
            "browser_press_key" => {
                let Press { key } = read(args)?;
                if !self
                    .may(self.on_page(&format!("Press {key}")), String::new())
                    .await
                {
                    return Ok(DENIED.into());
                }
                page.press(&key).await?;
                self.arrive(None).await?
            }
            "browser_select_option" => {
                let Select { target, values } = read(args)?;
                let title = format!("Choose in {}", page.label(&target)?);
                if !self.may(self.on_page(&title), values.join("\n")).await {
                    return Ok(DENIED.into());
                }
                page.choose(&target, &values).await?;
                self.arrive(None).await?
            }
            "browser_mouse_wheel" => {
                let Scroll { delta_x, delta_y } = read(args)?;
                page.scroll(delta_x, delta_y).await?;
                self.arrive(None).await?
            }
            "browser_handle_dialog" => {
                let Reply {
                    accept,
                    prompt_text,
                } = read(args)?;
                let asked = page.state().dialog.map(|dialog| dialog.message);
                let answer = if accept { "Accept" } else { "Dismiss" };
                let title = self.on_page(&format!("{answer} a dialog"));
                if !self.may(title, asked.unwrap_or_default()).await {
                    return Ok(DENIED.into());
                }
                page.answer(accept, prompt_text).await?;
                page.show("Answered the page".into(), None);
                self.arrive(None).await?
            }
            "browser_wait_for" => {
                let Wait {
                    time,
                    text,
                    text_gone,
                } = read(args)?;
                page.show("Waited for the page".into(), None);
                let time = time.map(|time| Duration::from_secs_f64(time.clamp(0.0, LONGEST_WAIT)));
                let came = match (&text, &text_gone, time) {
                    (None, None, None) => return Err("Pass `text`, `textGone` or `time`.".into()),
                    (None, None, Some(time)) => {
                        tokio::time::sleep(time).await;
                        None
                    }
                    (text, gone, limit) => {
                        let came = page.wait(text.as_deref(), gone.as_deref(), limit).await?;
                        (!came).then_some("It didn't come to that in time. This is the page now.")
                    }
                };
                self.arrive(came).await?
            }
            "browser_take_screenshot" => return self.shoot(read(args)?).await,
            "browser_console_messages" => {
                let Messages { level } = read(args)?;
                let level = level.as_deref().unwrap_or("info");
                let level =
                    Level::parse(level).ok_or("`level` is error, warning, info or debug.")?;
                let said = page.messages().into_iter().filter(|m| m.level <= level);
                let lines = said.map(|m| {
                    let level = format!("{:?}", m.level).to_uppercase();
                    let from = if m.from.is_empty() { "" } else { " @ " };
                    format!("[{level}] {}{from}{}", m.text, m.from)
                });
                or_none(lines.collect(), "The page wrote nothing like that.")
            }
            "browser_network_requests" => {
                let Requests { r#static, filter } = read(args)?;
                let filter = filter.map(|filter| regex::Regex::new(&filter)).transpose();
                let filter = filter.map_err(|e| e.to_string())?;
                let (mut lines, mut left_out) = (Vec::new(), 0);
                for request in page.requests() {
                    if filter.as_ref().is_some_and(|f| !f.is_match(&request.url)) {
                        continue;
                    }
                    if !r#static && request.is_static() && request.is_fine() {
                        left_out += 1;
                        continue;
                    }
                    let end = match (&request.failure, &request.status) {
                        (Some(failure), _) => format!(" => [FAILED] {failure}"),
                        (None, Some((code, text))) => format!(" => [{code}] {text}"),
                        (None, None) => String::new(),
                    };
                    lines.push(format!("[{}] {}{end}", request.method, request.url));
                }
                let mut text = or_none(lines, "There were no such requests.");
                if left_out > 0 {
                    let _ = write!(text, "\n\n{left_out} files of the page that loaded well aren't shown; `static` shows them.");
                }
                text
            }
            "browser_resize" => {
                let args: Resize = read(args)?;
                let device = args.device.as_deref().map(known_device).transpose()?;
                let own = device.map(|device| (device.width, device.height));
                let (width, height) = match (args.width, args.height, own) {
                    (Some(width), Some(height), _) | (None, None, Some((width, height))) => {
                        (width, height)
                    }
                    _ => return Err("Give both `width` and `height`, or a `device`.".into()),
                };
                if !SIZES.contains(&width) || !SIZES.contains(&height) {
                    let (least, most) = (SIZES.start(), SIZES.end());
                    return Err(format!("`width` and `height` are from {least} to {most}."));
                }
                let was_on = page.resize(width, height, device);
                page.show(format!("Made the page {width} × {height}"), None);
                let mut text = format!("The page is {width} by {height} now.");
                if let Some(device) = device {
                    let _ = write!(text, " It's on {}.", device.name);
                }
                if was_on != device {
                    text.push_str(
                        " Sites are told of another device when they load: open the address again.",
                    );
                }
                text
            }
            "browser_close" => match page.close() {
                true => "Closed the page.".into(),
                false => "No page was open.".into(),
            },
            other => return Err(format!("unknown tool `{other}`")),
        };
        Ok(truncate(text).into())
    }

    /// Ask first asks before what changes something; the other levels don't.
    async fn may(&self, title: String, detail: String) -> bool {
        request_permission(
            self.ctx,
            self.caller,
            self.thread_id,
            PermissionKind::Acp,
            true,
            title,
            detail,
        )
        .await
    }

    /// `what`, with the site it's done on.
    fn on_page(&self, what: &str) -> String {
        let url = url::Url::parse(&self.page.state().url).ok();
        match url.as_ref().and_then(|url| url.host_str()) {
            Some(host) => format!("{what} on {host}"),
            None => what.into(),
        }
    }

    /// What the agent is told once it has done something: where it is, and what
    /// the page is like now. A site that turned out not to be allowed is asked
    /// for on the way.
    async fn arrive(&self, first: Option<&str>) -> Result<String, String> {
        let mut said = Vec::from_iter(first.map(str::to_string));
        while let Some(blocked) = self.page.take_blocked() {
            match self.ask_for(&blocked).await? {
                Some(refused) => {
                    said.push(refused);
                    break;
                }
                None => self.page.go(&blocked.url).await?,
            }
        }
        if self.page.take_file_wish() {
            said.push(
                "The page asks for a file, which you can't give it. If it needs one, ask the user."
                    .into(),
            );
        }
        let state = self.page.state();
        if state.url.is_empty() {
            said.push("No page is open.".into());
            return Ok(said.join("\n\n"));
        }
        said.push(self.about());
        if state.dialog.is_none() {
            said.push(match self.page.news().await {
                Ok(Some(shown)) => snapshot(&shown),
                Ok(None) => "The snapshot is the same as before.".into(),
                Err(e) => e,
            });
        }
        Ok(said.join("\n\n"))
    }

    /// Has the user decide about a site. What to tell the agent when it stays
    /// closed.
    async fn ask_for(&self, blocked: &Blocked) -> Result<Option<String>, String> {
        let Blocked { url, host, .. } = blocked;
        if host.is_empty() {
            return Ok(Some(format!("{url} can't be opened here.")));
        }
        // A page may have any number of these, mostly ads.
        if blocked.is_frame {
            return Ok(Some(format!(
                "The page has a frame from {host}, which stays empty: the user hasn't allowed that site."
            )));
        }
        match ask_for_site(self.ctx, self.thread_id, host, url).await {
            SiteAnswer::Once => self.page.allow_once(host)?,
            SiteAnswer::Always => {
                let allowed = crate::preferences::allow_site(self.ctx, host).await;
                allowed.map_err(|e| e.message)?;
            }
            SiteAnswer::No => {
                return Ok(Some(format!(
                "The user didn't allow {host}, so it didn't open. Go on without it, or ask them."
            )))
            }
        }
        Ok(None)
    }

    /// Playwright MCP's "Page" section.
    fn about(&self) -> String {
        let state = self.page.state();
        let mut about = format!("### Page\n- Page URL: {}", state.url);
        if !state.title.is_empty() {
            let _ = write!(about, "\n- Page Title: {}", state.title);
        }
        if let Some((code, text)) = self.page.status().filter(|(code, _)| *code >= 300) {
            let _ = write!(about, "\n- HTTP status: {code} {text}");
        }
        let said = self.page.messages();
        let count = |level| said.iter().filter(|m| m.level == level).count();
        let (errors, warnings) = (count(Level::Error), count(Level::Warning));
        if errors + warnings > 0 {
            let _ = write!(about, "\n- Console: {errors} errors, {warnings} warnings");
        }
        if let Some(error) = state.error {
            let _ = write!(about, "\n- {error}");
        }
        if let Some(dialog) = state.dialog {
            let _ = write!(
                about,
                "\n- The page asks {:?} ({:?} dialog) and waits: answer with browser_handle_dialog",
                dialog.message, dialog.kind
            );
        }
        about
    }

    async fn shoot(&self, shot: Shot) -> Result<ToolOutput, String> {
        if !takes_images(self.ctx, self.caller, self.thread_id) {
            return Err("You can't be shown pictures here: this agent doesn't take images. Use browser_snapshot, which describes the page as text.".into());
        }
        if shot.full_page && shot.target.is_some() {
            return Err("Pass `fullPage` or `target`, not both.".into());
        }
        let is_jpeg = match shot.r#type.as_deref() {
            None | Some("png") => false,
            Some("jpeg") => true,
            Some(_) => return Err("`type` is png or jpeg.".into()),
        };
        let picture = self
            .page
            .picture(shot.target.as_deref(), shot.full_page, is_jpeg)
            .await?;
        self.page.show("Took a screenshot".into(), None);
        Ok(ToolOutput {
            text: self.about(),
            images: vec![picture],
        })
    }
}

/// Whether a picture would reach the model. For the app's own agent the
/// provider's side says it instead, with where the picture is
/// (`provider::wire`).
fn takes_images(ctx: &AppContext, caller: BackendKind, thread_id: &str) -> bool {
    match caller {
        BackendKind::Native => true,
        BackendKind::Acp => {
            let sessions = ctx.state.acp_sessions.lock().unwrap();
            sessions.get(thread_id).is_none_or(|session| session.images)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_name_has_its_definition() {
        let defs = browser_defs();
        let names: Vec<_> = defs.iter().map(|d| d["name"].as_str().unwrap()).collect();
        assert_eq!(names, BROWSER_TOOLS);
    }
}
