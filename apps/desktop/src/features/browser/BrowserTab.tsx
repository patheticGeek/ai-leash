import { webAddressHost } from "@ai-leash/core/text";
import type {
  BrowserHistoryAction,
  BrowserPageSize,
} from "@ai-leash/core/types";
import { useUiHost } from "@ai-leash/ui/host";
import { BrowserPanel, BrowserUnavailable } from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useBrowserDevices, useBrowserProgram } from "../../data/browser";
import { getPreferences } from "../../data/preferences";
import { useSubAgent } from "../../data/subAgents";
import { useThreadRow } from "../../data/threads";
import {
  findAgentPage,
  followBrowserPictures,
  getBrowserPage,
  goToAddress,
  hasPage,
  openBlockedOnce,
  refusedPage,
  resizeAgentPage,
  restoreBrowserPage,
  sendBrowserInput,
  stopBrowserPage,
  subscribeBrowserPages,
  viewBrowserPage,
} from "../../lib/browserPages";
import { isMacPlatform, shortcutForEvent } from "../../lib/shortcuts";
import { api } from "../../lib/tauriApi";
import { useAppStore, type WorkspaceTab } from "../../store";
import { saveAllowedSites } from "./saveAllowedSites";
import { useOpenFileAddress } from "./useOpenFileAddress";

const isAppShortcut = (e: KeyboardEvent) =>
  shortcutForEvent(e, isMacPlatform()) !== null;

// A website in a tab (docs/features/browser.md): `BrowserPanel` around the
// pictures of a page that Rust runs in a browser (`lib/browserPages.ts`).
export default function BrowserTab({ tab }: { tab: WorkspaceTab }) {
  const program = useBrowserProgram();
  const openSettings = useAppStore((s) => s.openSettings);
  if (program === undefined) return null;
  if (program !== null) {
    return tab.kind === "agentbrowser" && tab.threadId ? (
      <AgentsBrowser tab={tab} threadId={tab.threadId} />
    ) : (
      <Browser tab={tab} />
    );
  }
  return (
    <BrowserUnavailable
      onOpenSettings={() => openSettings("browser", "Browser program")}
    />
  );
}

// The page of a thread's agent, which the user can take over.
function AgentsBrowser({
  tab,
  threadId,
}: {
  tab: WorkspaceTab;
  threadId: string;
}) {
  const { id } = tab;
  const run = useSyncExternalStore(
    subscribeBrowserPages,
    () => getBrowserPage(id).run,
  );
  const thread = useThreadRow(threadId);
  const subAgent = useSubAgent(threadId);
  useEffect(() => findAgentPage(id), [id]);
  return (
    <Browser
      key={run}
      tab={tab}
      agent={{
        threadId,
        isRunning:
          thread?.runningSince !== undefined || subAgent?.status === "running",
      }}
    />
  );
}

function Browser({
  tab: { id, url: savedUrl = "", pageSize },
  agent,
}: {
  tab: WorkspaceTab;
  agent?: { threadId: string; isRunning: boolean };
}) {
  const devices = useBrowserDevices();
  const page = useSyncExternalStore(subscribeBrowserPages, () =>
    getBrowserPage(id),
  );
  const setBrowserTab = useAppStore((s) => s.setBrowserTab);
  const openSettings = useAppStore((s) => s.openSettings);
  const requestComposerFocus = useAppStore((s) => s.requestComposerFocus);
  const { openExternal } = useUiHost();
  const showToast = useToast();
  const openFileAddress = useOpenFileAddress();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // What had the focus when the user asked for a page, until it's there.
  const askedFrom = useRef<Element | null>(null);

  // A no-op for a page that's already open.
  useEffect(() => {
    if (savedUrl !== "") restoreBrowserPage(id, savedUrl);
  }, [id, savedUrl]);

  const { state, pending, cursor } = page;
  const held = state?.agent;
  const isWatched = agent !== undefined && held?.control !== "user";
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
  const url = refused?.url ?? pending?.url ?? (state?.url || savedUrl);

  function go(to: string) {
    // A tab with no page yet keeps what was asked for.
    if (!agent && !state?.url)
      setBrowserTab(id, { url: to, title: webAddressHost(to) });
    askedFrom.current = document.activeElement;
    goToAddress(id, to);
  }

  function run(command: Promise<unknown>) {
    command.catch((e) => showToast({ type: "error", body: String(e) }));
  }

  function takeOver(threadId: string) {
    askedFrom.current = document.activeElement;
    run(api.browserTakeOver(threadId));
  }

  function handBack(threadId: string) {
    run(api.browserHandBack(threadId));
    requestComposerFocus();
  }

  function onPageSize(size: BrowserPageSize | null) {
    setBrowserTab(id, { pageSize: size ?? undefined });
    if (agent && size) resizeAgentPage(id, size);
  }

  function onHistory(action: BrowserHistoryAction) {
    if (action === "stop") stopBrowserPage(id);
    else if (refused && action === "reload") goToAddress(id, refused.url);
    else if (canReturn && action === "back") run(api.browserDismissBlocked(id));
    else run(api.browserHistory(id, action));
  }

  function allowOnce() {
    if (!state?.blocked) return;
    askedFrom.current = document.activeElement;
    openBlockedOnce(id, state.blocked);
  }

  async function alwaysAllow() {
    const blocked = state?.blocked;
    if (!blocked) return;
    const sites = getPreferences().browserAllowedSites;
    await saveAllowedSites([...sites, blocked.host]);
    askedFrom.current = document.activeElement;
    goToAddress(id, blocked.url);
  }

  return (
    <BrowserPanel
      url={url}
      isNew={
        isWatched
          ? !state?.url && !state?.isLoading && !state?.error
          : !hasPage(page) && !refused && !state?.error
      }
      title={state?.title ?? ""}
      isLoading={pending !== null || !!state?.isLoading}
      canGoBack={canReturn || !!state?.canGoBack}
      canGoForward={!!state?.canGoForward}
      error={pending ? null : (state?.error ?? null)}
      blocked={pending ? null : (state?.blocked ?? null)}
      dialog={state?.dialog ?? null}
      pageSize={
        held
          ? { ...held.size, zoom: pageSize?.zoom ?? null }
          : (pageSize ?? null)
      }
      devices={devices}
      onPageSize={onPageSize}
      agent={
        agent && {
          control: held?.control ?? "agent",
          isWaiting: held?.isWaiting ?? false,
          lastAction: held?.lastAction,
          isRunning: agent.isRunning,
          onTakeOver: () => takeOver(agent.threadId),
          onHandBack: () => handBack(agent.threadId),
        }
      }
      view={{
        fieldRef,
        cursor,
        onView: (view) => viewBrowserPage(id, view),
        followPictures: (draw) => followBrowserPictures(id, draw),
        onInput: (event) => void sendBrowserInput(id, event),
        isAppShortcut,
      }}
      onGo={go}
      onOpenFile={openFileAddress}
      onHistory={onHistory}
      onRetry={() => goToAddress(id, url)}
      onOpenExternal={() => openExternal(url)}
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
