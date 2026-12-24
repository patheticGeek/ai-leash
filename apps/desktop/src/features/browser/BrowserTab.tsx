import { webAddressHost } from "@ai-leash/core/text";
import type { BrowserFocus, BrowserHistoryAction } from "@ai-leash/core/types";
import { useUiHost } from "@ai-leash/ui/host";
import { BrowserPanel, BrowserUnavailable } from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useBrowserSupported } from "../../data/browser";
import { getPreferences } from "../../data/preferences";
import {
  focusBrowserPage,
  getBrowserPage,
  goToAddress,
  hasPage,
  openBlockedOnce,
  refusedPage,
  restoreBrowserPage,
  stopBrowserPage,
  subscribeBrowserPages,
} from "../../lib/browserPages";
import { api } from "../../lib/tauriApi";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore, type WorkspaceTab } from "../../store";
import { useOpenFileAddress } from "./useOpenFileAddress";
import { usePagePlacement } from "./usePagePlacement";
import { useSaveAllowedSites } from "./useSaveAllowedSites";

// Rust's news that the page has the keyboard comes just before the app's own
// webview knows that it doesn't.
const FOCUS_LEAVES_MS = 50;

// A website in a tab (docs/features/browser.md): `BrowserPanel` around a page
// that Rust lays over it (`lib/browserPages.ts`).
export default function BrowserTab({ tab }: { tab: WorkspaceTab }) {
  const isSupported = useBrowserSupported();
  if (isSupported === undefined) return null;
  return isSupported ? <Browser tab={tab} /> : <BrowserUnavailable />;
}

function Browser({ tab: { id, url: savedUrl = "" } }: { tab: WorkspaceTab }) {
  const page = useSyncExternalStore(subscribeBrowserPages, () =>
    getBrowserPage(id),
  );
  const setBrowserTab = useAppStore((s) => s.setBrowserTab);
  const openSettings = useAppStore((s) => s.openSettings);
  const saveSites = useSaveAllowedSites();
  const { openExternal } = useUiHost();
  const showToast = useToast();
  const openFileAddress = useOpenFileAddress();
  const boxRef = useRef<HTMLDivElement>(null);
  const standInRef = useRef<HTMLDivElement>(null);

  usePagePlacement(id, boxRef, standInRef);
  // The page has the keyboard, which the app only knows from Rust. Focus goes
  // to its stand-in, so when a menu or toast hides the page, what's typed
  // doesn't land where the app had focus before (the message box).
  useTauriEvent<BrowserFocus>("browser://focus", ({ tabId }) => {
    if (tabId !== id) return;
    setTimeout(() => {
      // Back in the app already.
      if (document.hasFocus()) return;
      standInRef.current?.focus({ preventScroll: true });
    }, FOCUS_LEAVES_MS);
  });
  // After it's placed, so the page opens where it belongs. A no-op for one
  // that's already open.
  useEffect(() => {
    if (savedUrl !== "") restoreBrowserPage(id, savedUrl);
  }, [id, savedUrl]);

  const { state, pending, picture } = page;
  const refused = pending ? null : refusedPage(state);
  // The page that was left for the refused address is still there.
  const canReturn = refused !== null && !!state?.url;
  const url = refused?.url ?? pending?.url ?? (state?.url || savedUrl);

  function go(to: string) {
    // A tab with no page yet keeps what was asked for.
    if (!state?.url) setBrowserTab(id, { url: to, title: webAddressHost(to) });
    goToAddress(id, to);
  }

  function run(command: Promise<unknown>) {
    command.catch((e) => showToast({ type: "error", body: String(e) }));
  }

  function onHistory(action: BrowserHistoryAction) {
    if (action === "stop") stopBrowserPage(id);
    else if (refused && action === "reload") goToAddress(id, refused.url);
    else if (canReturn && action === "back") run(api.browserDismissBlocked(id));
    else run(api.browserHistory(id, action));
  }

  async function alwaysAllow() {
    const blocked = state?.blocked;
    if (!blocked) return;
    const sites = getPreferences().browserAllowedSites;
    await saveSites([...sites, blocked.host]);
    goToAddress(id, blocked.url);
  }

  return (
    <BrowserPanel
      url={url}
      isNew={!hasPage(page) && !refused && !state?.error}
      title={state?.title ?? ""}
      isLoading={pending !== null || !!state?.isLoading}
      canGoBack={canReturn || !!state?.canGoBack}
      canGoForward={!!state?.canGoForward}
      error={pending ? null : (state?.error ?? null)}
      blocked={pending ? null : (state?.blocked ?? null)}
      snapshot={picture}
      pageRef={boxRef}
      standInRef={standInRef}
      onFocusPage={() => focusBrowserPage(id)}
      onGo={go}
      onOpenFile={openFileAddress}
      onHistory={onHistory}
      onRetry={() => goToAddress(id, url)}
      onOpenExternal={() => openExternal(url)}
      onAllowOnce={() => state?.blocked && openBlockedOnce(id, state.blocked)}
      onAlwaysAllow={() => run(alwaysAllow())}
      onDismissBlocked={() => run(api.browserDismissBlocked(id))}
      onOpenSettings={() => openSettings("browser", "Allowed sites")}
    />
  );
}
