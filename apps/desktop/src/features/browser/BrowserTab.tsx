import { webAddressHost } from "@ai-leash/core/text";
import type { BrowserEvent, BrowserHistoryAction } from "@ai-leash/core/types";
import { resolvePath } from "@ai-leash/core/workspace";
import { useUiHost } from "@ai-leash/ui/host";
import {
  BrowserPanel,
  BrowserUnavailable,
  useOpenSiteToast,
} from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { useBrowserDevices, useBrowserProgram } from "../../data/browser";
import { getPreferences } from "../../data/preferences";
import {
  followBrowserPictures,
  getBrowserPage,
  goToAddress,
  hasPage,
  openBlockedOnce,
  refusedPage,
  reopenFilePage,
  restoreBrowserPage,
  restoreFilePage,
  sendBrowserInput,
  stopBrowserPage,
  subscribeBrowserPages,
  viewBrowserPage,
} from "../../lib/browserPages";
import { baseName } from "../../lib/rebasePath";
import { isMacPlatform, shortcutForEvent } from "../../lib/shortcuts";
import { api } from "../../lib/tauriApi";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore, type WorkspaceTab } from "../../store";
import { tabAreaOf } from "../../store/panelSlice";
import { tabFilePath } from "../tabs/tabFilePath";
import { saveAllowedSites } from "./saveAllowedSites";
import { useOpenFileAddress } from "./useOpenFileAddress";

const isAppShortcut = (e: KeyboardEvent) =>
  shortcutForEvent(e, isMacPlatform()) !== null;

// The HTML file a tab is for: the page of it that's shown, and what can be done
// with its file.
function usePageFile(tab: WorkspaceTab) {
  const checkoutPath = useActiveCheckout()?.path ?? null;
  const openInEditor = useAppStore((s) => s.openInEditor);
  const showToast = useToast();
  if (tab.path === undefined) return null;
  // A tool call's Preview opens the path the agent wrote, which can be
  // relative to the checkout.
  const root = checkoutPath ? resolvePath("/", checkoutPath) : null;
  const shown = tab.trail?.pages[tab.trail.at];
  const path =
    root === null
      ? tab.path
      : resolvePath(root, shown ? root + shown.path : tab.path);
  const showError = (e: unknown) =>
    showToast({ type: "error", body: String(e) });
  return {
    path,
    shownPath: tabFilePath(tab, checkoutPath) ?? path,
    onViewSource: () =>
      void openInEditor(path, baseName(path)).catch(showError),
    onOpenExternal: () => void api.openPathExternally(path).catch(showError),
  };
}

// A website in a tab, or an HTML file of the project
// (docs/features/browser.md): `BrowserPanel` around the pictures of a page that
// Rust runs in a browser (`lib/browserPages.ts`).
export default function BrowserTab({ tab }: { tab: WorkspaceTab }) {
  const program = useBrowserProgram();
  const file = usePageFile(tab);
  const openSettings = useAppStore((s) => s.openSettings);
  if (program === undefined) return null;
  if (program !== null) return <Browser tab={tab} />;
  return (
    <BrowserUnavailable
      file={file ?? undefined}
      onOpenSettings={() => openSettings("browser", "Browser program")}
    />
  );
}

function Browser({ tab }: { tab: WorkspaceTab }) {
  const { id, url: savedUrl = "", pageSize, path, trail } = tab;
  const file = usePageFile(tab);
  const checkoutKey = JSON.stringify(useActiveCheckout()?.ref);
  const devices = useBrowserDevices();
  const page = useSyncExternalStore(subscribeBrowserPages, () =>
    getBrowserPage(id),
  );
  const area = useAppStore((s) => tabAreaOf(s, id)) ?? "";
  const setBrowserTab = useAppStore((s) => s.setBrowserTab);
  const openSettings = useAppStore((s) => s.openSettings);
  const requestComposerFocus = useAppStore((s) => s.requestComposerFocus);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const askToOpenSite = useOpenSiteToast();
  const { openExternal } = useUiHost();
  const showToast = useToast();
  const openFileAddress = useOpenFileAddress();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // What had the focus when the user asked for a page, until it's there.
  const askedFrom = useRef<Element | null>(null);

  // A no-op for a page that's already open.
  useEffect(() => {
    if (path === undefined && savedUrl !== "") restoreBrowserPage(id, savedUrl);
  }, [id, path, savedUrl]);
  const restoreFile = useEffectEvent((checkout: string, file: string) =>
    restoreFilePage(id, JSON.parse(checkout), file, trail),
  );
  useEffect(() => {
    if (path !== undefined && checkoutKey) restoreFile(checkoutKey, path);
  }, [path, checkoutKey]);

  // A website is never in an HTML file's tab: it gets one beside it.
  function openSite(to: string) {
    openPanelTab("browser", { url: to, label: webAddressHost(to) });
  }

  // What the user followed a link to in an HTML file's page. Its text is the
  // agent's, so nothing it links to leaves the app unasked.
  useTauriEvent<BrowserEvent>(
    path === undefined ? null : "browser://event",
    (event) => {
      if (event.type !== "link" || event.tabId !== id) return;
      const { url } = event;
      if (/^file:/i.test(url)) openFileAddress(url);
      else if (/^https?:/i.test(url)) openSite(url);
      else askToOpenSite(url, () => openExternal(url));
    },
  );

  const { state, pending, cursor } = page;
  const agent = state?.agent;
  const isWatched = agent !== undefined && agent.control !== "user";
  // Whoever asked for a page, or took one over, gets its keyboard with it,
  // unless they've gone elsewhere meanwhile.
  useEffect(() => {
    const from = askedFrom.current;
    if (page.pending || isWatched || !from) return;
    askedFrom.current = null;
    const { activeElement, body } = document;
    if (hasPage(page) && (activeElement === from || activeElement === body)) {
      fieldRef.current?.focus({ preventScroll: true });
    }
  }, [page, isWatched]);

  // The agent is refused in its thread, where the user is asked.
  const refused = pending || isWatched ? null : refusedPage(state);
  // The page that was left for the refused address is still there.
  const canReturn = refused !== null && !!state?.url;
  const url =
    file?.path ?? refused?.url ?? pending?.url ?? (state?.url || savedUrl);

  function go(to: string) {
    if (file) {
      openSite(to);
      return;
    }
    // A tab with no page yet keeps what was asked for.
    if (!state?.url) setBrowserTab(id, { url: to, title: webAddressHost(to) });
    askedFrom.current = document.activeElement;
    goToAddress(id, to);
  }

  function run(command: Promise<unknown>) {
    command.catch((e) => showToast({ type: "error", body: String(e) }));
  }

  function takeOver() {
    askedFrom.current = document.activeElement;
    run(api.browserTakeOver(id));
  }

  function handBack() {
    run(api.browserHandBack(id));
    requestComposerFocus();
  }

  function onHistory(action: BrowserHistoryAction) {
    if (action === "stop") stopBrowserPage(id);
    else if (refused && action === "reload") goToAddress(id, refused.url);
    else if (canReturn && action === "back") run(api.browserDismissBlocked(id));
    else run(api.browserHistory(id, action));
  }

  // A file's page stays, with the site that was refused in it.
  async function loadWithSite(host: string) {
    await api.browserAllowOnce(id, host);
    await api.browserHistory(id, "reload");
  }

  function allowOnce() {
    if (!state?.blocked) return;
    if (file) {
      run(loadWithSite(state.blocked.host));
      return;
    }
    askedFrom.current = document.activeElement;
    openBlockedOnce(id, state.blocked);
  }

  async function alwaysAllow() {
    const blocked = state?.blocked;
    if (!blocked) return;
    const sites = getPreferences().browserAllowedSites;
    await saveAllowedSites([...sites, blocked.host]);
    if (file) {
      await api.browserHistory(id, "reload");
      return;
    }
    askedFrom.current = document.activeElement;
    goToAddress(id, blocked.url);
  }

  return (
    <BrowserPanel
      url={url}
      file={file ?? undefined}
      isNew={
        path === undefined &&
        (isWatched
          ? !state?.url && !state?.isLoading && !state?.error
          : !hasPage(page) && !refused && !state?.error)
      }
      title={state?.title ?? ""}
      isLoading={pending !== null || !!state?.isLoading}
      canGoBack={canReturn || !!state?.canGoBack}
      canGoForward={!!state?.canGoForward}
      error={pending ? null : (state?.error ?? null)}
      blocked={pending ? null : (state?.blocked ?? null)}
      dialog={state?.dialog ?? null}
      pageSize={pageSize ?? null}
      devices={devices}
      onPageSize={(size) => setBrowserTab(id, { pageSize: size ?? undefined })}
      agent={agent && { ...agent, onTakeOver: takeOver, onHandBack: handBack }}
      view={{
        fieldRef,
        cursor,
        area,
        onView: (view) => viewBrowserPage(id, view),
        followPictures: (draw) => followBrowserPictures(id, draw),
        onInput: (event) => void sendBrowserInput(id, event),
        isAppShortcut,
      }}
      onGo={go}
      onOpenFile={openFileAddress}
      onHistory={onHistory}
      onRetry={() =>
        path === undefined
          ? goToAddress(id, url)
          : reopenFilePage(id, path, trail)
      }
      onOpenExternal={file ? file.onOpenExternal : () => openExternal(url)}
      onAllowOnce={allowOnce}
      onAlwaysAllow={() => run(alwaysAllow())}
      onDismissBlocked={() => run(api.browserDismissBlocked(id))}
      onAnswerDialog={(isAccepted, text) =>
        run(api.browserAnswerDialog(id, isAccepted, text))
      }
      onOpenSettings={() => openSettings("browser", "Allowed sites")}
    />
  );
}
