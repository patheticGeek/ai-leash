# Browser tab

Open a website or your own dev server in a tab beside the thread, without
leaving AI Leash. It's for you: agents can't see the page or control it, and
have no tool for it.

The browser tab is only available on Linux for now. On other systems the tab
chooser leaves it out, and **Settings > Browser** says so.

## Open a page

1. Open the tab chooser with the **+** button in the side panel and choose
   **Browser**. Each pick opens a new tab, and you can have several.
2. Type an address and press **Enter**. `localhost:3000`, `127.0.0.1:8080/x`
   and other bare IP addresses open with http, and `example.com` with https.
   An `http://` or `https://` you type yourself is kept.

There's no search engine, so plain words aren't an address, and the tab says
so. Other kinds of address (`file:`, `ftp:`) don't open.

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
the list is the `browserAllowedSites` preference.
