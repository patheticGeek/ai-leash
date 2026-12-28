import { webAddressHost } from "@ai-leash/core/text";
import { resolvePath } from "@ai-leash/core/workspace";
import { useUiHost } from "@ai-leash/ui/host";
import {
  HtmlFilePanel,
  HtmlPreviewPanel,
  useOpenSiteToast,
} from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useEffectEvent, useState } from "react";
import { useBrowserProgram } from "../../data/browser";
import { pageUrl, visit } from "../../lib/pageTrail";
import { baseName } from "../../lib/rebasePath";
import { api } from "../../lib/tauriApi";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { useAppStore, type WorkspaceTab } from "../../store";
import { useOpenFileAddress } from "../browser/useOpenFileAddress";
import { tabFilePath } from "../tabs/tabFilePath";
import { useSaveHtml } from "./useHtmlPreviewActions";

// The file's page: where it's served, and the address to start at. A new `key`
// loads it again.
type Opened = { origin: string; url: string; key: string };

// HTML in a tab of its own: a thread's ```html block (`tab.html`), or an
// `.html` file (`tab.path`) served as a page, in a browser tab's frame.
export default function HtmlPreviewTab({ tab }: { tab: WorkspaceTab }) {
  const saveHtml = useSaveHtml();
  if (tab.html !== undefined) {
    return (
      <HtmlPreviewPanel
        title={tab.label}
        html={tab.html}
        onSave={(html) => void saveHtml(html)}
      />
    );
  }
  return tab.path ? <HtmlFile tab={tab} path={tab.path} /> : null;
}

// Whether a page's message has a click or key press behind it (the frame's count
// as the app's too), so that a script can't open things by itself.
const isUserActing = () => navigator.userActivation?.isActive === true;

function HtmlFile({ tab, path }: { tab: WorkspaceTab; path: string }) {
  const { id, reloads = 0, trail } = tab;
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string>();
  const [loads, setLoads] = useState(0);
  const checkout = useActiveCheckout();
  const checkoutPath = checkout?.path ?? null;
  const checkoutKey = JSON.stringify(checkout?.ref);
  const hasBrowser = useBrowserProgram() !== null;
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const setPageTrail = useAppStore((s) => s.setPageTrail);
  const openFileAddress = useOpenFileAddress();
  const openInEditor = useAppStore((s) => s.openInEditor);
  const askToOpenSite = useOpenSiteToast();
  const { openExternal, openPath } = useUiHost();
  const showToast = useToast();

  // Where the tab was, when it comes back into view or is loaded again.
  const start = useEffectEvent(
    (page: { origin: string; path: string }): Opened => ({
      origin: page.origin,
      url: trail?.pages[trail.at]?.url ?? pageUrl(page.path),
      key: `${reloads}.${loads}`,
    }),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reloads` and `loads` re-run it to load the page again
  useEffect(() => {
    if (!checkoutKey) return;
    let isStale = false;
    api
      .openProjectPage(JSON.parse(checkoutKey), path)
      .then((page) => {
        if (isStale) return;
        setOpened(start(page));
        setError(undefined);
      })
      .catch((e) => {
        if (!isStale) setError(String(e));
      });
    return () => {
      isStale = true;
    };
  }, [checkoutKey, path, reloads, loads]);

  // A tool call's Preview opens the path the agent wrote, which can be
  // relative to the checkout.
  const root = checkoutPath ? resolvePath("/", checkoutPath) : null;
  const shown = trail?.pages[trail.at];
  const fullPath =
    root === null ? path : resolvePath(root, shown ? root + shown.path : path);

  const showError = (e: unknown) =>
    showToast({ type: "error", body: String(e) });

  function onPage(url: string, pagePath: string) {
    if (!opened || !url.startsWith(`${opened.origin}/`)) return;
    const page = { url: url.slice(opened.origin.length), path: pagePath };
    setPageTrail(id, visit(trail, page));
  }

  function step(by: number) {
    const page = trail?.pages[trail.at + by];
    if (!trail || !page) return;
    setPageTrail(id, { ...trail, at: trail.at + by });
    setLoads(loads + 1);
  }

  // A website is a page of its own, in a tab beside this one: the file stays.
  function go(url: string) {
    if (hasBrowser)
      openPanelTab("browser", { url, label: webAddressHost(url) });
    else openExternal(url);
  }

  // The page's text is the agent's, so nothing it links to leaves the app
  // unasked; the browser tab has its allow list.
  function follow(url: string) {
    if (!isUserActing()) return;
    if (/^file:/i.test(url)) openFileAddress(url);
    else if (hasBrowser && /^https?:/i.test(url)) go(url);
    else askToOpenSite(url, () => openExternal(url));
  }

  function openLinkedFile(linkPath: string) {
    if (!opened || !isUserActing()) return;
    api
      .findProjectPageFile(opened.origin, linkPath)
      .then((file) => openPath(file))
      .catch(showError);
  }

  return (
    <HtmlFilePanel
      title={tab.title ?? tab.label}
      path={fullPath}
      shownPath={tabFilePath(tab, checkoutPath) ?? path}
      src={opened && opened.origin + opened.url}
      loadKey={opened?.key ?? ""}
      error={error}
      canGoBack={!!trail && trail.at > 0}
      canGoForward={!!trail && trail.at < trail.pages.length - 1}
      onBack={() => step(-1)}
      onForward={() => step(1)}
      onPage={onPage}
      onLink={follow}
      onFile={openLinkedFile}
      onReload={() => setLoads(loads + 1)}
      onViewSource={() =>
        void openInEditor(fullPath, baseName(fullPath)).catch(showError)
      }
      onGo={go}
      onOpenFile={openFileAddress}
      onOpenExternal={() =>
        void api.openPathExternally(fullPath).catch(showError)
      }
    />
  );
}
