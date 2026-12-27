# Browser tab

Open a website or your own dev server in a tab beside the thread, without
leaving AI Leash. Your tabs are yours: agents can't see or control them. An
agent has [a page of its own](#the-agents-browser), to try out what it builds,
which you can watch and take over.

Websites need a Chromium-family browser on your computer: Chrome, Chromium,
Brave or Edge. AI Leash runs it out of sight and shows its pages in the tab.
It uses a profile of its own, so your bookmarks, logins and open windows in that
browser aren't touched. [HTML files](#html-files) open without one.

## The browser it uses

AI Leash uses the first one it finds: on Linux on your `PATH`, on macOS in
`/Applications` or `~/Applications`, and on Windows where they install
themselves. It doesn't download one. **Settings > Browser** shows which one is in
use. To use another, enter its path or its name on your `PATH` under **Browser
program**. Open pages load again in it the next time you enter an address.

If there's none, the tab says so and links to the setting.

The browser starts when a tab first opens a site, not with AI Leash, and ends when
you quit, or by itself if AI Leash crashes. Agents' pages open in a second one,
which starts when an agent first needs it.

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
restarting AI Leash, a tab opens its last address again once you show it.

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
its own: when the agent shows you one with
[`open_file`](./tools.md#show-you-a-file), from a link in a thread, and from the
**Preview** button on the file's tab or on the tool call that wrote it.

It works as it would on a web server: links lead to the project's other pages,
and the stylesheets, scripts, images and data it loads from the project work.
**Back** and **Forward** go through the pages you've been to, and the tab
remembers them. A folder's address shows its `index.html`, and `/about` finds
`about.html`. A link that starts with `/` is looked for from the top of the
project, then in the opened file's folder and the ones above it, so a built site
in `dist/` works too.

- A link to a website opens in a browser tab of its own, by [the same
  rules](#which-sites-open) as any other. Where the app can't open websites,
  it asks before opening your system browser.
- A link to another kind of file, such as Markdown or a PDF, opens it in the
  app.

The address shows the file's path in the project; click it for the full path.
**View source**, next to it, opens the file in the editor, and **Reload** loads
the page again. Enter a web address there and the site opens in a tab of its
own, or in your system browser where the app can't open websites.

The page has no network: anything it loads from another site, such as a script
or a font from a CDN, doesn't load. Files outside the project, and those that
start with a dot or are in such a folder (`.env`, `.git/`), aren't served, though
a page that's in a hidden folder itself has what's in there. What it keeps in
`localStorage` lasts until you quit AI Leash. **Open in system browser** opens
it without those limits.

### How HTML files are kept apart

A page can read the project, so it must have no way to send it anywhere:

- It's served over `project-page://<token>.localhost/`, with the checkout's paths
  (`crates/core/src/project_pages.rs`, `page_protocol.rs` in the shell). The
  token is random, so a page can't ask for another project's files.
- Each response's Content Security Policy allows that origin only.
- `frame-src` in `apps/desktop/index.html` keeps the frame from being navigated
  to a website, which a page's own policy can't.
- The frame is sandboxed: it can't navigate the app, open windows or show
  dialogs. Its origin isn't the app's, so the app's page and commands are out of
  reach.
- A script put in front of each page reports its address and passes on the links
  the frame can't follow. The app acts on a link only right after a click or key
  press.

In code it's a `preview` tab with a `path` (`HtmlPreviewTab`), drawn by
`HtmlFilePanel` with the same `AddressBar` as `BrowserPanel`, around a
`ProjectPageFrame`. `WorkspaceTab.trail` has the pages for Back and Forward.

## Which sites open

Only sites you allow open. Servers on your own computer always do:
`localhost`, names ending in `.localhost`, `127.x.x.x` and `[::1]`. The list
starts out empty.

When you go to any other site, the tab shows which site it is and asks:

- **Allow once** opens it in this tab, until you close the tab.
- **Always allow** adds it to your list.

If the open page tries to go to a site that isn't allowed (a link, a redirect,
a form or an embedded frame), the page stays, and a bar above it says what was
blocked, with the same two choices.

A name with letters from other alphabets is shown in its encoded form
(`xn--…`), so a look-alike of a site you know can't pass for it.

### The list

**Settings > Browser** has the list. Type a site or paste a URL, which is
reduced to its site, and press **Enter**. To remove one, select it and press
**Delete**, or use its menu.

| Entry | Allows |
| --- | --- |
| `example.com` | `example.com` and `www.example.com` |
| `docs.example.com` | `docs.example.com` and `www.docs.example.com` |
| `*.example.com` | `example.com` and all its subdomains |

An entry covers http and https and every port. A whole ending such as `*.com`
isn't accepted. A change applies from the next page an open tab loads.

## The agent's browser

Every agent, the native one and external ones, can open web pages itself: to
check that the change it made to your site works, to reproduce a bug, or to
read a page that needs JavaScript. Ask for it in plain words, such as "try the
sign-up form on localhost:3000". The thread shows each thing the agent does with
it as a tool call, and you can [watch the page](#watch-it-and-take-over).

Each thread's agent has one page, 1280 by 720 pixels at first. It can be made to
be on [the same devices](#see-a-page-as-on-a-phone) as yours. It closes when the
agent is done with it, when you clear or delete the thread, and when AI Leash
quits. A sub-agent has its own, which closes when it reports back.

Agents use the same browser program as your tabs, but with a profile of their own:
they're **signed in nowhere you haven't signed them in**, whatever you're signed in
to in your tabs. All agents in all projects share that profile, and it's kept
[until you clear it](#browsing-data). Sites see the same browser [as they do with
you](#what-sites-see).

### Watch it and take over

The first time a thread's agent opens a page, the **Agent's browser** tab opens
beside the thread. If you close it, it doesn't open by itself again in that thread.
**Agent's browser** in the tab chooser brings it back, and so does the globe on the
agent's browser calls while it has a page. A sub-agent's page doesn't open by
itself: use the globe in the sub-agent's own tab.

You see the page as the agent does, at the size it has there, with a pointer where
the agent last did something. The line above it says what that was. You can only
look: the page's zoom is yours to choose, and the rest is the agent's.

**Take over** gives you the page, for example to sign in, to get past a check
that you're human, or to show the agent what you mean:

1. Choose **Take over**. The agent finishes what it had begun first.
2. Use the page as in a tab of your own, with its toolbar and
   [size](#see-a-page-as-on-a-phone).
3. Choose **Hand back**. The agent goes on with the page as you left it.

While you have the page, the agent can't use it **or see it**, so it doesn't see a
password you type. Whatever it wants of the page waits, and its tool call says
**Waiting for you to hand back**. Afterwards it's told that you had
the page, not what you did there, and it sees the page as you left it. An action that had to wait isn't carried out, since the
page may be another one by then: the agent looks again and decides.

Closing the tab while you have the page hands it back.

Where you sign in, agents stay signed in, in every thread and project, until you
[clear their browsing data](#browsing-data).

The phone doesn't show the agent's page.

### What it may open and do

The [list of sites](#the-list) is the same for both. When the agent goes to a
site that isn't on it, a prompt in the thread asks you:

- **Allow once** allows the site until the agent's page closes.
- **Always allow** adds it to your list, for your tabs too.
- **Deny** leaves it closed, and tells the agent so.

This is asked at every permission level, **Full access** included, and also for
external agents. On your phone you can allow it once or deny it. A site that's only
embedded in a page (a frame) stays empty without asking, and the agent is told.

What the agent does on an allowed site follows [the thread's permission
level](./tools.md#your-choices): **Ask first** asks before it opens a page,
clicks, types, presses a key, chooses in a dropdown or answers a dialog. Reading, scrolling,
pointing and screenshots don't ask, and neither does anything at the other
two levels. An external agent asks as its own mode says.

### Its tools

| Tool | Does |
| --- | --- |
| `browser_navigate`, `browser_navigate_back` | Open an address, go back |
| `browser_snapshot` | Read the page as text, with a ref for each element |
| `browser_click`, `browser_hover`, `browser_type`, `browser_press_key`, `browser_select_option`, `browser_mouse_wheel` | Use the page |
| `browser_handle_dialog` | Answer `alert`, `confirm` and `prompt` |
| `browser_wait_for` | Wait for a text to come or go, or for a time |
| `browser_take_screenshot` | A picture of the page, all of it or one element |
| `browser_console_messages`, `browser_network_requests` | What the page logged and loaded, and what failed |
| `browser_resize` | Another size, or a device by its name, such as `iPhone 16` |
| `browser_close` | Close the page |

A model that doesn't take images can't be shown a screenshot, and is told so. The
snapshot works for every model.

It can't upload or download files, run scripts of its own in the page, drag, or have
several pages open. It isn't built to get past checks that you're human.

### How it's built

Names, arguments and answers follow [Playwright
MCP](https://github.com/microsoft/playwright-mcp) (0.0.88), which many agents
know, and so do the time limits (cited where they're in the code). It isn't
Playwright itself: that would be a second browser, outside the list of sites.

- `tools/browser_tools.rs` has the tools and asks you; `browser/agent.rs` is the
  page (`AgentPage`), a tab with the id `agent:<thread>`. It's in a `Browser` of
  the agents' own (`browser/owners.rs`): another process, with its own profile.
- The snapshot is the browser's accessibility tree (`browser/snapshot.rs`), frames
  included. An element's ref stays the same as long as the element is there, and
  is never given to another. After an action the agent gets the new snapshot.
- An action waits until its element shows, stands still, is enabled and isn't
  covered (`browser/element.js`), scrolls to it, and then clicks or types with the
  same `Input` commands as your tabs. It ends once what it set off has loaded.
- `browser/control.rs` has who holds the page. Every call first waits for its turn
  (`AgentPage::turn`), and taking over waits for the turn of the call that runs. What
  the user does to an agent's page is refused in Rust while the agent has it
  (`Browsers::for_user`).
- The window gets the page the way it gets yours, on `browser://event` and
  `browser_next_frame`; `BrowserState.agent` has the rest (who has it, its size, the
  last action). In the window it's an `agentbrowser` tab: `BrowserTab` with
  `BrowserPanel`'s `agent`, which adds `AgentLine` and, over the picture,
  `AgentMark`. The site never sees the mark.
- A denied site isn't a failure of the page: the refusal comes from the same
  judge as for your tabs, and the tool asks you and goes on.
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
deletes them for every site you opened, and **Clear agents' browsing data** does
for the agents' browser. Your list of allowed sites stays.

## How it's kept apart

The page runs in another program, a browser with a profile of its own, which
`crates/core/src/browser/` drives over the Chrome DevTools Protocol:

- All the page gets from AI Leash is what you type, paste and point at, and the
  files you pick. All AI Leash takes from it is its picture, its title and
  address, the pointer's shape and what you copy.
- The profile is in AI Leash's data folder (`browser/<name>`, and
  `browser-agents/<name>` for the agents), a folder per browser program, and
  separate for development builds.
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
| The browser's name, in the user agent and the `Sec-CH-UA` headers | Its own. Chromium's headless mode says "HeadlessChrome", see below |
| `navigator.webdriver` | False, as a person browses (`--disable-blink-features=AutomationControlled`) |
| The screen and the window | Your screen (`--screen-info`), and a window as big as the tab's page with the browser's toolbar (`Browser.setWindowBounds`). A frame from another site sees the real window, so it isn't enough to tell the page |
| The graphics card | Your own, rather than drawing in software |
| The pointer | A mouse (`--blink-settings`) |
| Languages, time zone, fonts, codecs | The system's, by themselves |

How it's kept out of sight differs:

- **Linux**: it isn't in headless mode, but has no display
  (`--ozone-platform=headless`), so sites see the browser itself. It's also
  started without `DISPLAY`, `WAYLAND_DISPLAY` and the session bus, so nothing
  can show a window or a dialog for it on X11 or Wayland.
- **macOS and Windows** have no such display, so there it's Chromium's headless
  mode. The browser starts twice: the first time to ask it for its name and
  client hints, the second with that name without "Headless" (`--user-agent`,
  and `Emulation.setUserAgentOverride` for the hints). A shared worker, and a
  service worker no page of its site is open for, still have no client hints.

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
