# Browser tab

Open a website, your own dev server or an [HTML file](#html-files) in a tab beside
the thread, without leaving AI Leash. [Agents use the same tabs](#agents-in-the-browser), to try out
what they build: one of yours or one they open, which you can watch and take
over.

It needs a Chromium-family browser on your computer: Chrome, Chromium, Brave or
Edge. AI Leash runs it out of sight and shows its pages in the tab.
It uses a profile of its own, so your bookmarks, logins and open windows in that
browser aren't touched.

## The browser it uses

AI Leash uses the first one it finds: on Linux on your `PATH`, on macOS in
`/Applications` or `~/Applications`, and on Windows where they install
themselves. It doesn't download one. **Settings > Browser** shows which one is in
use. To use another, enter its path or its name on your `PATH` under **Browser
program**. Open pages load again in it the next time you enter an address.

If there's none, the tab says so and links to the setting.

The browser starts when a tab or an agent first opens a site, not with AI Leash,
and ends when you quit, or by itself if AI Leash crashes.

## Open a page

1. Open the tab chooser with the **+** button in the side panel and choose
   **Browser**, or press **Ctrl+Shift+B** (**Command+Shift+B** on macOS). Each
   time opens a new tab, and you can have several.
2. Type an address and press **Enter**. `localhost:3000`, `127.0.0.1:8080/x`
   and other bare IP addresses open with http, and `example.com` with https.
   An `http://` or `https://` you type yourself is kept.

There's no search engine, so plain words aren't an address, and the tab says
so. The full path of a file opens that file, an `.html` one [as a
page](#html-files). Other kinds of address (`ftp:`) don't open.

The toolbar has **Back**, **Forward**, **Reload** (**Stop** while a page
loads), the address, the [page's size](#see-a-page-as-on-a-phone), and **Open in
system browser**. The address starts with
the site you're really on: `https://github.com@example.net/` reads
`example.net`. Click it to see and edit the whole URL; **Esc** puts it back.

The tab is named after the page, and pointing at it shows the full address.
Like any tab, it can be [dragged](./ui-shell.md#moving-tabs-between-the-thread-area-and-the-tool-panel)
into the thread area. Switching to another tab or thread, or closing the side
panel, hides the page and leaves it running; closing the tab ends it. After
restarting AI Leash, a tab opens its last address again once you show it, or
once an agent uses it.

The app's shortcuts (such as **Ctrl+K** and **Ctrl+Shift+B**) work while the page has the keyboard.
All other keys go to the page, **Tab** too. Copy, cut and paste use your system's
clipboard. Only text can be pasted.

When a page asks something (JavaScript's `alert`, `confirm` and `prompt`), a bar
above it has the question and its buttons. The page waits until you answer.

## See a page as on a phone

A page is as big as its tab. To see it at another size, such as a phone's, click
the button with a screen and a phone on it, next to **Open in system browser**:

- **A device** has the size, pixel ratio and touch of the real one, and sites are
  told they're on it: an iPhone's Safari, a Pixel's Chrome. The list is Chrome
  DevTools', with the rest of it under **More devices**.
- **Size** takes any width and height from 50 to 9999, and turns the page on its
  side with **Rotate**. Typing a size keeps the rest and makes the page's size
  **Custom**.
- **Pixel ratio** is what the page is told, for a site that has sharper images
  for sharper screens.
- **Zoom** is how big you see the page, which it isn't told. **Fit** shrinks it
  until it fits the tab.
- **Touch** makes your pointer a finger: a click is a tap, and dragging scrolls.
  The page is laid out as on a phone.
- **Fit tab** goes back to the tab's own size.

The button shows the size while there's one. Each tab keeps its own, after a
restart too.

A page finds out about its new size at once. About the device a site only hears
when it loads, so **Reload** if it's one that sends phones another page.

It's still your browser that draws the page: what only Safari gets wrong doesn't
show. A frame from another site keeps your screen's pixel ratio.

## HTML files

An `.html` or `.htm` file from your project opens as a page in a browser tab of
its own: from the Files tab and its search, from a mention or a link to it, when
the agent shows you one with [`open_file`](./tools.md#show-you-a-file), and
from the Diff tab's open button.

**Settings > Files > HTML files open by default as** chooses between
**Preview** (the page, as above; the default) and **Source**, which opens all of
those in the [editor](./editor.md#preview-html) instead. Each device has its own
choice. Either way:

- A link or mention with lines (`page.html#L12`, `@page.html:12-18`), and an
  `open_file` with a line, open the source at those lines.
- The **Preview** button on the file's tab or on the tool call that wrote it,
  and a file's address typed in a browser tab, show the page.
- A file you just created in the Files tab, and one opened from a review
  comment, open in the editor.

It works as it would on a web server: links lead to the project's other pages,
and the stylesheets, scripts, images and data it loads from the project work.
**Back** and **Forward** go through the pages you've been to, and the tab
remembers them. A folder's address shows its `index.html`, and `/about` finds
`about.html`. A link that starts with `/` is looked for from the top of the
project, then in the opened file's folder and the ones above it, so a built site
in `dist/` works too.

- A link to a website opens in a browser tab of its own, by [the same
  rules](#which-sites-open) as any other.
- A link to another kind of file, such as Markdown or a PDF, opens it in the
  app.
- A script can't do either by itself: it takes a click or key press.

The tab is like any other browser tab: it has the [page
sizes](#see-a-page-as-on-a-phone), and [agents](#agents-in-the-browser) can use
it. The address shows the file's path in the project; click it for the full path.
**View source**, next to it, opens the file in the editor, and **Reload** loads
the page again. Enter a web address there and the site opens in a tab of its own.

Like any page, it can load from the web and send to it: fonts, scripts and
images from a CDN work, and so do requests to your own dev server. A website in a
frame has to be [allowed](#which-sites-open). Its scripts can read the project's
other files too, so open only pages you trust with those.

Files outside the project, and those that start with a dot or are in such a
folder (`.env`, `.git/`), aren't served, though a page that's in a hidden folder
itself has what's in there. What a page keeps in `localStorage` or cookies lasts
until you quit AI Leash.

Without a [browser on your computer](#the-browser-it-uses), the tab offers **View
source** and **Open in system browser** instead.

### How HTML files are kept apart

Nothing keeps a page off the web. What's kept is which files it gets, and what
it shares with websites:

- **Only the project's files.** Each opened file has an address of its own,
  `http://project-<token>.localhost/`, with the checkout's paths. No server is
  behind it, and no port is open: the browser asks AI Leash before each request
  (`Fetch.requestPaused`), which answers with the file (`Fetch.fulfillRequest`;
  `crates/core/src/browser/files.rs`). `crates/core/src/project_pages.rs` says
  which file that is, and refuses the rest.
- **Not for websites.** The token is random and new in each run. A website can't
  go to such an address or have it in a frame, can't read what's there, and can't
  use it as an image or script either (`Cross-Origin-Resource-Policy`).
- **A tab for one or the other.** A website never opens in an HTML file's tab,
  nor the other way round. So **Back** can't mix them, and an agent is told when
  it's in another tab for that reason.
- **Storage of their own.** The pages are in a browser context of their own, in
  memory. They don't have your logins on websites, and leave nothing behind.

In code it's a `browser` tab with a `path`. `WorkspaceTab.trail` has the pages for
Back and Forward, which Rust keeps in step with the browser's history
(`browser/trail.rs`), so they're there after a restart too.

A thread's ```` ```html ```` block isn't one of these. It has no file, and it opens
in the [sandbox](./threads.md#the-sandbox) that it has in the thread, without
network. **Save** makes it a file, which opens here.

## Which sites open

Only sites you allow open. Servers on your own computer always do:
`localhost`, names ending in `.localhost`, `127.x.x.x` and `[::1]`. The list
starts out empty.

When you go to any other site, the tab shows which site it is and asks:

- **Allow once** opens it in this tab, until the tab closes.
- **Always allow** adds it to your list.

If the open page tries to go to a site that isn't allowed (a link, a redirect,
a form or an embedded frame), the page stays, and a bar above it says what was
blocked, with the same two choices.

A name with letters from other alphabets is shown in its encoded form
(`xn--…`), so a look-alike of a site you know can't pass for it.

### The list

**Settings > Browser** has the list. Type a site or paste a URL, which is
reduced to its site, and press **Enter**. To remove one, point at it and
click the bin, or select it and press **Delete**.

| Entry | Allows |
| --- | --- |
| `example.com` | `example.com` and `www.example.com` |
| `docs.example.com` | `docs.example.com` and `www.docs.example.com` |
| `*.example.com` | `example.com` and all its subdomains |

An entry covers http and https and every port. A whole ending such as `*.com`
isn't accepted. A change applies from the next page an open tab loads.

## Agents in the browser

Every agent, the native one and external ones, can use the Browser tabs: to
check that the change it made to your site works, to reproduce a bug, or to
read a page that needs JavaScript. Ask for it in plain words, such as "try the
sign-up form on localhost:3000", or "look at the page I have open". The thread
shows each thing the agent does there as a tool call.

There's one kind of tab. An agent can:

- **use a tab you have open**, beside its thread or beside another thread that
  works in the same checkout. It doesn't ask for that first. If you don't say
  which one, it takes the Browser tab in front beside its thread.
- **open a new one**, beside its thread. It comes to the front as a file the agent
  shows you does, and is yours to use too.

Either can be an [HTML file](#html-files) of the project: the agent opens one by its
path.

So an agent can read the pages you have open there. It can't see the tabs of other
projects, or those beside a thread without a project other than its own, except
one you [mention to the thread](./threads.md#mention-a-terminal-or-a-browser-tab):
drag a Browser tab onto the message box to say which page you mean, and the
agent can use exactly that tab. A sub-agent and a side thread use the tabs of the
thread they belong to.

An agent uses one tab at a time, and a tab is used by one agent at a time. It has
the tab until its turn ends; the next turn goes on with it. A tab an agent opened
stays until you or the agent close it, a sub-agent's too.

All tabs are in the same browser with the same profile. So an agent is
**signed in wherever you signed in with the Browser tab**, and what it does on
such a site it does as you.

### Watch it and take over

While an agent uses a tab, a line under the address says so and what it did last,
and a pointer shows where on the page. The globe on the agent's browser calls
brings the tab forward. You can only look: how big the page is drawn is yours to
choose, and the rest is the agent's. When its turn ends, the tab is as it was
before, with the page as the agent left it.

**Take over** gives you the page, for example to sign in, to get past a check
that you're human, or to show the agent what you mean:

1. Choose **Take over**. The agent finishes what it had begun first.
2. Use the page as always, with its toolbar and
   [size](#see-a-page-as-on-a-phone).
3. Choose **Hand back**. The agent goes on with the page as you left it.

While you have the page, the agent can't use it **or see it**, so it doesn't see a
password you type. Whatever it wants of the browser waits, and its tool call says
**Waiting for you to hand back**. Once you do, its next call tells it that it has
the page back and should carry on. It isn't told what you did there, but it sees
the page as you left it. An action that had to wait isn't carried out, since the
page may be another one by then: the agent looks again and decides.

If you use the page without taking it over, between two of the agent's turns, it's
only told that you used it, and has to look again too.

If you close the tab, the agent is told with its next call, and can go on in
another.

The phone doesn't show Browser tabs.

### What it may open and do

The [list of sites](#the-list) is the same for agents and for you. When the agent goes to a
site that isn't on it, a prompt in the thread asks you:

- **Allow once** allows the site in that tab, until the tab closes.
- **Always allow** adds it to your list.
- **Deny** leaves it closed, and tells the agent so.

This is asked at every permission level, **Full access** included, and also for
external agents. On your phone you can allow it once or deny it. A site that's only
embedded in a page (a frame) stays empty without asking, and the agent is told.

What the agent does on an allowed site follows [the thread's permission
level](./tools.md#your-choices): **Ask first** asks before it opens a page,
clicks, types, presses a key, chooses in a dropdown, answers a dialog, or closes a
tab it didn't open. Reading, scrolling, changing to another tab,
pointing and screenshots don't ask, and neither does anything at the other
two levels. An external agent asks as its own mode says.

### Its tools

| Tool | Does |
| --- | --- |
| `browser_tabs` | List the tabs, open a new one, select one, or close one. A tab you mentioned can be named by its handle (`tab`) |
| `browser_navigate`, `browser_navigate_back` | Open an address, go back |
| `browser_snapshot` | Read the page as text, with a ref for each element |
| `browser_click`, `browser_hover`, `browser_type`, `browser_press_key`, `browser_select_option`, `browser_mouse_wheel` | Use the page |
| `browser_handle_dialog` | Answer `alert`, `confirm` and `prompt` |
| `browser_wait_for` | Wait for a text to come or go, or for a time |
| `browser_take_screenshot` | A picture of the page, all of it or one element |
| `browser_console_messages`, `browser_network_requests` | What the page logged and loaded, and what failed |
| `browser_resize` | Another size, or a device by its name, such as `iPhone 16` |
| `browser_close` | Close the tab it uses |

All but `browser_tabs` are about the tab the agent uses: the one it selected or
opened last. Without one, they take the Browser tab in front beside the thread, or
open a new one, and say which. An action isn't carried out on a page the agent
hasn't seen yet: it gets the page to look at first.

A model that doesn't take images can't be shown a screenshot, and is told so. The
snapshot works for every model.

A new tab is as big as the side panel leaves it, so a page may show as on a narrow
screen until the agent gives it a size with `browser_resize`. That's the tab's
[page size](#see-a-page-as-on-a-phone), so you can change it back.

It can't upload or download files, run scripts of its own in the page, or drag. It isn't built to get past checks that you're human.

### How it's built

Names, arguments and answers follow [Playwright
MCP](https://github.com/microsoft/playwright-mcp) (0.0.88), which many agents
know, and so do the time limits (cited where they're in the code). It isn't
Playwright itself: that would be a second browser, outside the list of sites.

- `tools/browser_tools.rs` has the tools and asks you; `browser/agent.rs` is what
  they do in a tab (`AgentPage`).
- `browser/drivers.rs` has which tab each thread's agent uses (`AgentTabs`). The
  tabs are the window's: it tells Rust of all of them whenever they change
  (`browser_set_tabs`, from `followTabs` in `useBrowserEvents.ts`). A tab an agent
  opens, closes or resizes goes the other way, as `opened`, `closed` and `sized` on
  `browser://event`.
- An agent lets go of its tab where its turn ends (`thread::turn_ended`, and for a
  sub-agent the end of its `SubAgentLink`), and still has it selected.
- What a page writes to its console is kept for every tab, so an agent that comes
  later can read it. Its requests are only listened to once an agent uses the tab.
- The snapshot is the browser's accessibility tree (`browser/snapshot.rs`), frames
  included. An element's ref stays the same as long as the element is there, and
  is never given to another. After an action the agent gets the new snapshot.
- An action waits until its element shows, stands still, is enabled and isn't
  covered (`browser/element.js`), scrolls to it, and then clicks or types with the
  same `Input` commands as your tabs. It ends once what it set off has loaded.
- `browser/control.rs` has who holds a tab. Every call first waits for its turn
  (`AgentTabs::turn`), and taking over waits for the turn of the call that runs. What
  the user does to a page is refused in Rust while an agent has it
  (`Browser::for_user`).
- `BrowserState.agent` is there while an agent uses the tab: who has it, and the
  last action. `BrowserTab` passes it on as `BrowserPanel`'s `agent`, which adds
  `AgentLine` and, over the picture, `AgentMark`. The site never sees the mark.
- A denied site isn't a failure of the page: the refusal comes from the same
  judge as when you go somewhere, and the tool asks you and goes on.
- Its screenshots have one pixel per CSS pixel, on a phone too, and its clicks
  there are a mouse's (Playwright does both): the browser doesn't answer a touch
  while nobody looks at the page.
- Screenshots reach an external agent as MCP image content. OpenAI-compatible
  and Ollama models get them in a message after the tool's result
  (`provider/wire.rs`), as OpenAI's API takes only text from a tool.

## What pages can't do

- Download files.
- Use the camera, microphone or location, or show notifications. These are
  refused without asking.
- Open windows. A pop-up or a link to a new window opens in the same tab, if
  its site is allowed.
- Fill the screen.
- Reach AI Leash (see [How it's kept apart](#how-its-kept-apart)).

A page whose certificate isn't trusted doesn't open.

## What doesn't work yet

The tab shows a picture of the page, so what a browser draws in windows of its
own is missing:

- The pickers of date, time and colour fields. You can type in the fields.
- The right-click menu, and the tooltips of `title` attributes.
- The browser's sign-in prompt (HTTP basic authentication): such a page says it
  couldn't open.
- The list an input method shows is at the tab's top left corner, not at the
  text you're typing.

Pictures are as sharp as the screen the browser started on. On a screen with
another scale, pages look softer until you restart AI Leash.

Some sites still check that you're human, as they do in any browser with a new
profile. Click the box they show as you would there.

## What the list doesn't protect against

- It covers pages and the frames in them, **not** the images, scripts and
  other requests a page makes. An allowed page can still load those from, and
  send data to, any other host.
- It says nothing about what's on an allowed site. A site where anyone can
  write can still show you misleading text or links.
- Allowed sites can reach servers on your computer and network the way they
  can in any browser.

## Browsing data

Cookies, storage and cache are kept between runs, apart from your system
browser's, so you stay signed in. **Settings > Browser > Clear browsing data**
deletes them for every site. Your list of allowed sites stays.

## How it's kept apart

The page runs in another program, a browser with a profile of its own, which
`crates/core/src/browser/` drives over the Chrome DevTools Protocol:

- All the page gets from AI Leash is what you type, paste and point at, and the
  files you pick. All AI Leash takes from it is its picture, its title and
  address, the pointer's shape and what you copy.
- The profile is in AI Leash's data folder (`browser/<name>`), a folder per
  browser, and separate for development builds.
- Rust decides what may load (`crates/core/src/browser_sites.rs`). The browser
  asks before each request for a page or a frame, and again on each redirect
  (`Fetch.enable` on the whole browser, so a pop-up can't be first). Once a page
  is there its address is judged again, since a site's service worker can answer
  without a request. The frontend only shows the decision. AI Leash's own
  address, such as the dev server's, is never allowed.
- A frame made of `data:` or `blob:` is the page's own content, and isn't
  judged.

- AI Leash drives the browser through two pipes that only they have
  (`--remote-debugging-pipe`, `browser/pipe.rs`). It listens on no port, so no
  other program can attach to it. It quits once the pipes close.

### What sites see

Sites should see the browser you chose as it is in a window of its own, no more
and no less: it's you who browses. It never takes the name of another browser or
system, unless you [put the page on a device](#page-sizes). Many sites turn away what looks like a program instead, so
`browser/launch.rs` sees to these:

| What | How |
| --- | --- |
| The browser's name, in the user agent and the `Sec-CH-UA` headers | Its own, in workers and what they ask for too. Headless, it would say "HeadlessChrome", see below |
| `navigator.webdriver` | False, as a person browses (`--disable-blink-features=AutomationControlled`) |
| The screen and the window | Your screen (`--screen-info`), and a window as big as the tab's page with the browser's toolbar (`Browser.setWindowBounds`). A frame from another site sees the real window, so it isn't enough to tell the page |
| The graphics card | Your own, rather than drawing in software (`--enable-gpu`) |
| The pointer | A mouse (`--blink-settings`) |
| Light or dark, less motion, more contrast | The system's, and they follow it when it changes, see below |
| Languages, time zone, fonts, codecs | The system's, by themselves: a new time zone at once, another language when the browser next starts |

It's kept out of sight by Chromium's headless mode, on every system: it shows no
window, dialog or print preview. On Linux it's told where to find the graphics
card (`--use-angle=gl-egl`), which it wouldn't without a display; nothing else
in how it's started depends on the system. It's also started without `DISPLAY`,
`WAYLAND_DISPLAY` and the session bus, so nothing can show for it by another way.

Headless, it calls itself "HeadlessChrome", so once it runs it's asked for its
name and told to use its usual one, taken from what it says itself:

- Pages, frames and workers get it with `Emulation.setUserAgentOverride`, along
  with the client hints from a page of the browser's own.
- Shared and service workers belong to no page, so the browser attaches us to
  each before it starts (`Target.setAutoAttach`). `browser/worker.js` corrects
  the name they see there, and the request for a service worker's script, which
  the browser makes itself, is corrected on its way out (`Fetch`).
- A service worker we're attached to never goes to sleep, so one that no page
  uses is ended after 30 seconds, about when the browser would have.

Pages get your system's look, though AI Leash itself is always dark, and so do
the form controls and scrollbars the browser draws for them. A page that has no
dark side stays as it is. All tabs follow a change right away, agents' too. It
works the same everywhere, and the browser is never left to find out by itself:

1. AI Leash reads it from the system (`src/desktop_look/` in the shell):

   | | Light or dark | Less motion | More contrast |
   | --- | --- | --- | --- |
   | Linux | Settings portal, or else GTK | GTK's animations, or the portal | Portal, or a high-contrast GTK theme |
   | macOS | `AppleInterfaceStyle` | Reduce motion | Increase contrast |
   | Windows | Apps' theme, or how dark a contrast theme's background is | Animation effects | A contrast theme |

2. Light or dark is set in the browser's own settings (`browser/look.rs`), in a
   page nobody sees. It keeps that, so it's only set again when it has changed.
   Telling the pages instead (`Emulation.setEmulatedMedia`) would make the
   frames in a light page dark, so that's only for a browser that won't take the
   setting.
3. Motion and contrast are told to the pages, as they're the same in every
   frame.

The colours of a Windows contrast theme (`forced-colors`) aren't among these:
only the browser can apply them.

The size of the system's text and a 12 or 24-hour clock change nothing for
sites in a Chromium with a window either: they get the browser's own text size,
and the time as the language writes it.

A page's timers and drawing aren't slowed down in a hidden tab
(`--disable-renderer-backgrounding` and the two flags beside it).

What a site can still tell: permissions and full screen are refused, as if you
had blocked them, and `navigator.clipboard`'s functions for writing are ours.

### Pictures

| Step | Where |
| --- | --- |
| The tab's box and the screen's scale are the page's size | `PageView` (`packages/ui`), `Browser::show` |
| The browser sends a JPEG whenever the page changes (`Page.startScreencast`) | `browser/mod.rs` |
| Only the newest is kept; a slow window skips the rest | `browser/frames.rs` |
| The window asks for the next once it has drawn the last, and gets raw bytes | `browser_next_frame`, `lib/browserPages.ts` |
| It's drawn on a canvas, one picture pixel to a screen pixel | `PageView` |

A page that doesn't change sends no more pictures, so its last one has to be
right:

- **After a resize** the browser may first send pictures of only a part of the
  page, and on a busy computer it sometimes leaves out the whole one. Without
  one that has all the page's pixels, filming starts over, up to six times
  (`Browser::film`). A picture of a part that comes in after the whole one is
  dropped (`Frames::put`).
- **After the tab was moved** between the thread area and the side panel, its
  elements are the same ones in another place (`TabContent.tsx`), but WebKit
  shows a moved canvas as empty until something is drawn on it. So `PageView`
  draws it once more when its `area` changes.

A tab that's off screen has no pictures made. Each page is in a browser window of
its own, as only a window's front tab is drawn. The scale and the screen are set
as the browser starts (`--force-device-scale-factor`), because the pictures
ignore the scale a page is given later.

### Page sizes

`browser/devices.json` is Chrome DevTools' list of devices, and
`browser/devices.rs` tells a page what DevTools does (`Emulation.*`): the size, the
pixel ratio, touch, and the device's own user agent and client hints. With **Touch**
at a size of your own it's DevTools' "mobile" device, a Pixel with Chrome.

The size is on the tab (`WorkspaceTab.pageSize`), and `PageView` sends it as the
page's (`BrowserView.emulated`) in place of its box. The zoom stays in the window:
it scales the canvas, and places on it back to the page's. A page without a
viewport tag is laid out wide on a phone and shrunk, which the browser says with
each picture, and `InputEvent::on_page` undoes for the place of a click.

### Input

An unseen text field lies over the canvas: only a field gets the system's paste
and input methods. It passes on mouse, wheel and key events in the DOM's terms.
They go in batches, the next once the last has arrived, so nothing overtakes.
`browser/input.rs` turns them into the protocol's `Input` commands, and plays a
drag inside the page itself, since there's no real pointer to drag with. With
touch, the browser makes touches of the mouse's events.

`browser/page.js` runs in every page, in a world the page can't see. It reports
the title, the pointer's shape and what's copied, and has a `<select>`'s menu
drawn in the page. A copy only reaches your clipboard within five seconds of a
click or key press in the page.

The saved address and title are on the tab (`WorkspaceTab.url`, `title`), and
the list and the browser's path are the `browserAllowedSites` and
`browserProgram` preferences, both this window's own: no phone can let a site in
here, or have a program started.

`cargo test -p ai-leash-core --lib browser -- --include-ignored` also runs the
tests that need a browser on this computer.
