# Browser tab

Open a website or your own dev server in a tab beside the thread, without
leaving AI Leash. It's for you: agents can't see the page or control it, and
have no tool for it.

Websites open only on Linux for now. On other systems the tab chooser leaves
the browser out, and **Settings > Browser** says so. [HTML files](#html-files)
open everywhere.

## Open a page

1. Open the tab chooser with the **+** button in the side panel and choose
   **Browser**. Each pick opens a new tab, and you can have several.
2. Type an address and press **Enter**. `localhost:3000`, `127.0.0.1:8080/x`
   and other bare IP addresses open with http, and `example.com` with https.
   An `http://` or `https://` you type yourself is kept.

There's no search engine, so plain words aren't an address, and the tab says
so. The full path of a file opens that file, an `.html` one [as a
page](#html-files). Other kinds of address (`ftp:`) don't open.

The toolbar has **Back**, **Forward**, **Reload** (**Stop** while a page
loads), the address, and **Open in system browser**. The address starts with
the site you're really on: `https://github.com@example.net/` reads
`example.net`. Click it to see and edit the whole URL; **Esc** puts it back.

The tab is named after the page, and pointing at it shows the full address.
Like any tab, it can be [dragged](./ui-shell.md#moving-tabs-between-the-thread-area-and-the-tool-panel)
into the thread area. Switching to another tab or thread, or closing the side
panel, hides the page and leaves it running; closing the tab ends it. After
restarting AI Leash, a tab opens its last address again once you show it.

The app's shortcuts (such as **Ctrl+K**) work while the page has the keyboard.
Copy, paste, undo and other text editing keys stay with the page.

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

## What pages can't do

- Download files.
- Use the camera, microphone or location, or show notifications. These are
  refused without asking.
- Open windows. A pop-up or a link to a new window opens in the same tab, if
  its site is allowed.
- Fill the screen.
- Reach AI Leash (see [How it's kept apart](#how-its-kept-apart)).

A page whose certificate isn't trusted doesn't open.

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

The page is a native webview of its own (WebKitGTK), not an iframe, in
`apps/desktop/src-tauri/src/browser/`:

- It gets none of Tauri's scripts, and commands are refused for any webview
  but the app's own. The app's `asset://` files answer only the app.
- Its data is in a folder of its own, separate for development builds.
- Rust decides what may load (`crates/core/src/browser_sites.rs`), before a
  request is made and again on each redirect and frame. The frontend only
  shows the decision. AI Leash's own address, such as the dev server's, is
  never allowed.

### The page and the app's interface

The system draws the page above everything the app draws, so it can't sit
under a menu. `lib/browserPages.ts` keeps each page in line with its tab, one
command at a time, and outlives the tab's view. `usePagePlacement` measures the
tab's box every frame while it's shown and sends only changes.

When something is drawn over the box, the app takes a picture of the page,
shows that in its place and hides the page until the way is clear.
`createOverlayWatch` (`packages/ui/src/primitives/overlayWatch.ts`) finds
what's in the way; see "Native views" in
`docs/design-guide.md`.

A page that takes the keyboard says so (`browser://focus`), and the tab moves
the app's own focus to the box's stand-in. A hidden page can't keep the
keyboard, so what you type while a toast is up is dropped instead of landing
in the message box, and the page gets the keyboard back when the way is clear,
unless you've gone somewhere else.

The saved address and title are on the tab (`WorkspaceTab.url`, `title`), and
the list is the `browserAllowedSites` preference, one of this window's own: no
phone can let a site in here.
