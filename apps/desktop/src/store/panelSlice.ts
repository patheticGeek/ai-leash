import type {
  BrowserPageSize,
  BrowserTrail,
  BrowserWindowTab,
} from "@ai-leash/core/types";
import { isHtmlFile, isSvgFile } from "@ai-leash/core/workspace";
import type { PanelId } from "@ai-leash/ui/settings";
import type { StateCreator } from "zustand";
import { getPreferences } from "../data/preferences";
import { deleteThread, getThread } from "../data/threads";
import { closeBrowserPage, reopenFilePage } from "../lib/browserPages";
import { LS_KEYS, rightPanelWidthStorageKey } from "../lib/localStorageKeys";
import {
  persistResizableWidth,
  readPersistedResizableWidth,
  removePersistedResizableWidth,
} from "../lib/resizableStorage";
import {
  dropTerminal,
  endTerminal,
  saveTerminalName,
} from "../lib/terminalSessions";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";

// Kinds `openPanelTab` opens (into the side panel by default).
export type PanelTabKind =
  | "filetree"
  | "subagents"
  | "terminal"
  | "file"
  | "actions"
  | "action"
  | "bgterminal"
  | "sidethread"
  | "diff"
  | "plan"
  | "browser";

// Every tab kind, either area: the panel kinds above plus the thread kinds
// `CenterPanel` has always shown. Any tab can be dragged between the centre
// and side areas (see `TabDnd.tsx`) except a thread's primary Agent tab, which
// is pinned to the centre; a project's primary tab, its Board, can move
// too (`canLeaveCentre`).
// `projectthread` is a project's board thread, beside its Board tab
// (`withProjectThreadTab`).
export type TabKind =
  | PanelTabKind
  | "primary"
  | "subagent"
  | "preview"
  | "projectthread";

export type TabArea = "center" | "side";

// Every kind this build knows, checked against `TabKind` both ways so a new
// kind can't be left out.
const KNOWN_TAB_KINDS = {
  filetree: true,
  subagents: true,
  terminal: true,
  file: true,
  actions: true,
  action: true,
  bgterminal: true,
  sidethread: true,
  diff: true,
  plan: true,
  browser: true,
  primary: true,
  subagent: true,
  preview: true,
  projectthread: true,
} satisfies Record<TabKind, true>;

const KNOWN_KINDS = new Set<unknown>(Object.keys(KNOWN_TAB_KINDS));

function isKnownTab(tab: { kind?: unknown }): tab is WorkspaceTab {
  return KNOWN_KINDS.has(tab.kind);
}

export interface WorkspaceTab {
  id: string;
  kind: TabKind;
  /** Also doubles as the Action id when kind is "action", and the
   * background terminal's id when kind is "bgterminal", same as it already
   * doubles as a filesystem path when kind is "file", or "browser" for an HTML
   * file's page. */
  path?: string;
  /** Terminal tabs only: text typed (not executed) at the prompt on open. */
  command?: string;
  /** Sub-agent tabs: the sub-agent session whose transcript it shows. */
  subThreadId?: string;
  /** Preview tabs: the HTML of a thread's ```html block. */
  html?: string;
  /** Browser tabs: the page's address, or the one asked for while there's no
   * page, to open again after a restart. */
  url?: string;
  /** Browser tabs: the size the user or an agent gave the page; absent: the
   * tab's. */
  pageSize?: BrowserPageSize;
  /** Side thread tabs: the main thread it was opened from. */
  threadId?: string;
  /** Browser tabs of an HTML file: the pages gone to from `path`, for Back and
   * Forward. */
  trail?: BrowserTrail;
  /** Side thread tabs only: the side thread's own thread (`SideThreadTab`). */
  sideThreadId?: string;
  /** The fallback title: "Terminal 2", a file's name, an Action's name. */
  label: string;
  /** Terminal tabs: the title the shell or a program set, else what
   * `TerminalPanel` derived (running program, opening command, cwd). Kept so
   * a restored tab shows it until the new shell sets its own.
   * Browser tabs: the page's title, else its host; an HTML file's name. */
  title?: string;
  /** Terminal tabs: the name the user gave it, over any other title. */
  userTitle?: string;
  /** Terminal tabs: another device started the shell, so only closing the tab
   * ends it. */
  isFromElsewhere?: boolean;
}

/** What a tab shows as its title: "Board" for the primary tab of a project's
 * board view (`isBoard`), else the user's name for it, then the title its
 * terminal set, then its label. */
export function tabTitle(tab: WorkspaceTab, isBoard = false): string {
  if (isBoard && tab.kind === "primary") return "Board";
  return tab.userTitle || tab.title || tab.label;
}

// What `openPreviewTab` opens: a ```html block's own HTML, or an `.html`
// file in the checkout on screen.
export type PreviewSource =
  | { html: string; label?: string }
  | { path: string; label?: string };

// A short, stable id for a block's HTML, so opening the same block twice
// re-activates its tab instead of adding another.
function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

// The Browser tab of the HTML file at `path`.
const isPageOf = (path: string) => (t: WorkspaceTab) =>
  t.kind === "browser" && t.path === path;

const newPageTab = (path: string, label = fileName(path)): WorkspaceTab => ({
  id: panelTabIdFor("browser"),
  kind: "browser",
  path,
  label,
});

// Whether opening `path` as a file shows its page rather than the editor
// (Settings > Files).
export const opensAsPage = (path: string) =>
  isHtmlFile(path) && getPreferences().htmlOpensAs === "preview";

// An HTML file's tab, back at the file it was opened for, or at `path` now that
// it has moved there: the pages it had been through were the old one's.
export function pageTabFromStart(
  tab: WorkspaceTab,
  path = tab.path,
): WorkspaceTab {
  const label = path === undefined ? tab.label : fileName(path);
  return { ...tab, path, label, trail: undefined, title: undefined };
}

// `panelTabs` is the side area, `threadTabs` the centre area — named for what
// each held before tabs could move between them, and kept so persisted tab
// state from earlier runs still loads.
export interface ThreadPanelState {
  panelTabs: WorkspaceTab[];
  activePanelTabId: string | null;
  // Missing values inherit the current app-wide defaults.
  sidePanelOpen?: boolean;
  rightPanelWidth?: number;
}

export interface ThreadTabsState {
  threadTabs: WorkspaceTab[];
  activeThreadTabId: string;
}

export const PRIMARY_TAB_ID = "primary";

export const PRIMARY_THREAD_TAB: WorkspaceTab = {
  id: PRIMARY_TAB_ID,
  kind: "primary",
  label: "Agent",
};

export const PROJECT_THREAD_TAB_ID = "projectthread";

export const PROJECT_THREAD_TAB: WorkspaceTab = {
  id: PROJECT_THREAD_TAB_ID,
  kind: "projectthread",
  label: "Project thread",
};

// Whether tab `id` may move out of the centre: any but the primary tab,
// which may only on a project's board (where it's the Board, not a thread).
export function canLeaveCentre(
  s: Pick<AppStore, "activeThreadId">,
  id: string,
) {
  if (id !== PRIMARY_TAB_ID) return true;
  const active = s.activeThreadId && getThread(s.activeThreadId);
  if (!active) return false;
  return active.isBoard === true;
}

// Tabs that never close: the primary tab, and a project's thread tab.
export function isPinnedTab(tab: WorkspaceTab): boolean {
  return tab.kind === "primary" || tab.kind === "projectthread";
}

// A project's board thread shows its board as the primary tab and the thread as
// a tab of its own, which starts in the side panel (and can be dragged into
// the centre). Adds that tab to saved (or new) tab state that lacks it,
// selected, and leaves state that has it alone, wherever it was dragged.
export function withProjectThreadTab(
  panel: ThreadPanelState | undefined,
  thread: ThreadTabsState | undefined,
): { panel: ThreadPanelState; thread: ThreadTabsState } {
  const panelState = panel ?? { panelTabs: [], activePanelTabId: null };
  const threadState = thread ?? {
    threadTabs: [PRIMARY_THREAD_TAB],
    activeThreadTabId: PRIMARY_TAB_ID,
  };
  const has = [...panelState.panelTabs, ...threadState.threadTabs].some(
    (t) => t.kind === "projectthread",
  );
  if (has) return { panel: panelState, thread: threadState };
  return {
    panel: {
      ...panelState,
      panelTabs: [PROJECT_THREAD_TAB, ...panelState.panelTabs],
      activePanelTabId: PROJECT_THREAD_TAB_ID,
    },
    thread: threadState,
  };
}

export type TabState = Pick<
  PanelSlice,
  "panelTabs" | "activePanelTabId" | "threadTabs" | "activeThreadTabId"
>;

export function tabAreaOf(s: TabState, id: string): TabArea | null {
  if (s.threadTabs.some((t) => t.id === id)) return "center";
  if (s.panelTabs.some((t) => t.id === id)) return "side";
  return null;
}

// The file the file tree highlights: the active tab of `preferred` if it's a
// file or an HTML file's page, else the other area's active tab if that one is.
function activePathFor(s: TabState, preferred: TabArea): string | null {
  const center = s.threadTabs.find((t) => t.id === s.activeThreadTabId);
  const side = s.panelTabs.find((t) => t.id === s.activePanelTabId);
  const order = preferred === "center" ? [center, side] : [side, center];
  const isOfFile = (t?: WorkspaceTab) =>
    t?.kind === "file" || t?.kind === "browser";
  return order.find((t) => isOfFile(t) && t?.path)?.path ?? null;
}

// Neighbour to activate when the active tab at `idx` leaves `tabs` (already
// without it) — the centre always falls back to the pinned primary tab.
function nextActive(
  tabs: WorkspaceTab[],
  idx: number,
  area: TabArea,
): string | null {
  const next = tabs[idx] ?? tabs[idx - 1] ?? null;
  return next?.id ?? (area === "center" ? PRIMARY_TAB_ID : null);
}

// The side threads open in the shown thread's tabs, in tab order.
export function sideThreadIdsOf(s: {
  threadTabs: WorkspaceTab[];
  panelTabs: WorkspaceTab[];
}): string[] {
  return [...s.threadTabs, ...s.panelTabs].flatMap((t) =>
    t.kind === "sidethread" && t.sideThreadId ? [t.sideThreadId] : [],
  );
}

// `s` without the tabs matching `remove` (never the primary tab), each area's
// active tab re-picked to match.
function tabsLeft(
  s: TabState,
  remove: (t: WorkspaceTab) => boolean,
): { left: TabState; removed: WorkspaceTab[] } {
  const drop = (t: WorkspaceTab) => !isPinnedTab(t) && remove(t);
  const removed = [...s.threadTabs, ...s.panelTabs].filter(drop);
  const threadTabs = s.threadTabs.filter((t) => !drop(t));
  const panelTabs = s.panelTabs.filter((t) => !drop(t));
  const pick = (
    tabs: WorkspaceTab[],
    kept: WorkspaceTab[],
    active: string | null,
    area: TabArea,
  ) =>
    kept.some((t) => t.id === active)
      ? active
      : nextActive(
          kept,
          tabs.findIndex((t) => t.id === active),
          area,
        );
  const left = {
    threadTabs,
    panelTabs,
    activeThreadTabId:
      pick(s.threadTabs, threadTabs, s.activeThreadTabId, "center") ??
      PRIMARY_TAB_ID,
    activePanelTabId: pick(s.panelTabs, panelTabs, s.activePanelTabId, "side"),
  };
  return { left, removed };
}

// Drops every tab matching `remove` from both areas, and the open-file buffers
// with them.
export function withoutTabs(
  s: TabState & Pick<AppStore, "openFiles" | "activePath">,
  remove: (t: WorkspaceTab) => boolean,
): Partial<AppStore> {
  const { left, removed } = tabsLeft(s, remove);
  if (removed.length === 0) return {};
  const closedPaths = new Set(
    removed.filter((t) => t.kind === "file").map((t) => t.path),
  );
  return {
    ...left,
    openFiles: s.openFiles.filter((f) => !closedPaths.has(f.path)),
    activePath: activePathFor(
      left,
      tabAreaOf(s, removed[0].id) === "center" ? "center" : "side",
    ),
  };
}

// The tabs of a thread that isn't on screen, with `tab` in its side panel, open
// and in front; or in front where it already is.
function withTabInFront(
  s: Pick<PanelSlice, "panelStateByThread" | "threadTabsByThread">,
  threadId: string,
  tab: WorkspaceTab,
): { panel: ThreadPanelState; thread: ThreadTabsState } {
  const { id } = tab;
  const panel = s.panelStateByThread[threadId] ?? {
    panelTabs: [],
    activePanelTabId: null,
  };
  const thread = s.threadTabsByThread[threadId] ?? {
    threadTabs: [PRIMARY_THREAD_TAB],
    activeThreadTabId: PRIMARY_TAB_ID,
  };
  if (thread.threadTabs.some((t) => t.id === id)) {
    return { panel, thread: { ...thread, activeThreadTabId: id } };
  }
  const panelTabs = panel.panelTabs.some((t) => t.id === id)
    ? panel.panelTabs
    : [...panel.panelTabs, tab];
  return {
    panel: { ...panel, panelTabs, activePanelTabId: id, sidePanelOpen: true },
    thread,
  };
}

// Ends what `tabs` keep running outside React for good: a terminal's shell and
// saved output, a browser tab's page. For tabs that are going: `isClosed` by the
// user, else with their thread or unsent draft, which leaves another device's
// shell running.
export function endTabs(tabs: WorkspaceTab[], isClosed = false) {
  for (const t of tabs) {
    if (t.kind === "browser") closeBrowserPage(t.id);
    if (t.kind !== "terminal") continue;
    if (t.isFromElsewhere && !isClosed) dropTerminal(t.id);
    else endTerminal(t.id).catch(console.error);
  }
}

// Every Browser tab there is, for the agents (`browser/drivers.rs`): those of the
// thread on screen, and the saved ones of the others.
export function browserWindowTabs(
  s: Pick<
    PanelSlice,
    | "panelTabs"
    | "activePanelTabId"
    | "sidePanelOpen"
    | "defaultSidePanelOpen"
    | "threadTabs"
    | "activeThreadTabId"
    | "panelStateByThread"
    | "threadTabsByThread"
  > &
    Pick<AppStore, "activeThreadId">,
): BrowserWindowTab[] {
  const tabsOf = (
    threadId: string,
    side: Partial<ThreadPanelState> = {},
    centre: Partial<ThreadTabsState> = {},
  ) => {
    // One in the side panel goes before one in the centre.
    const { panelTabs = [], activePanelTabId } = side;
    const sidePanelOpen = side.sidePanelOpen ?? s.defaultSidePanelOpen;
    const { threadTabs = [], activeThreadTabId } = centre;
    const inFront = [sidePanelOpen && activePanelTabId, activeThreadTabId];
    return [...panelTabs, ...threadTabs]
      .filter((t) => t.kind === "browser")
      .map((t) => ({
        tabId: t.id,
        threadId,
        url: t.url ?? "",
        title: t.title ?? "",
        path: t.path,
        trail: t.trail,
        isInFront: inFront.includes(t.id),
      }));
  };
  const { activeThreadId, panelStateByThread, threadTabsByThread } = s;
  const others = Object.keys({ ...panelStateByThread, ...threadTabsByThread });
  return [
    ...(activeThreadId ? tabsOf(activeThreadId, s, s) : []),
    ...others
      .filter((id) => id !== activeThreadId)
      .flatMap((id) =>
        tabsOf(id, panelStateByThread[id], threadTabsByThread[id]),
      ),
  ];
}

export function panelTabIdFor(kind: PanelTabKind, path?: string): string {
  if (kind === "file") return `file:${path}`;
  if (kind === "action") return `action:${path}`;
  if (kind === "bgterminal") return `bgterminal:${path}`;
  if (kind === "terminal") return `terminal:${crypto.randomUUID()}`;
  if (kind === "sidethread") return `sidethread:${crypto.randomUUID()}`;
  if (kind === "browser") return `browser:${crypto.randomUUID()}`;
  return kind;
}

// Whether `threadId` is a side thread open in a tab on screen.
export function isOpenSideThread(s: TabState, threadId: string): boolean {
  return [...s.threadTabs, ...s.panelTabs].some(
    (t) => t.kind === "sidethread" && t.sideThreadId === threadId,
  );
}

// Disk-persisted counterpart of `panelStateByThread`/
// `threadTabsByThread` — same shape, merged, keyed by thread id.
// Written only for threads that have actually been sent (see
// `persistActiveThreadTabState`'s doc comment), so a new/unsent thread's
// tabs never make it here and are gone once the app restarts. Read back at
// module load to seed both in-memory maps, so `threadSlice`'s existing
// switch-time restore logic (`get().panelStateByThread[id]` /
// `get().threadTabsByThread[id]`) transparently picks up whatever was
// saved on a previous run without needing its own separate restore path.
interface PersistedTabState extends ThreadPanelState, ThreadTabsState {}

// Saved tabs of a kind this build doesn't know are dropped: tab state is
// shared by every build on the machine (another worktree's app may have
// added a kind), and an unknown kind has nothing to render.
function loadPersistedTabState(): Record<string, PersistedTabState> {
  const parsed = localStorageJson.read<unknown>(LS_KEYS.tabState, {});
  if (!parsed || typeof parsed !== "object") return {};
  const map = parsed as Record<string, Record<string, unknown>>;
  return Object.fromEntries(
    Object.entries(map).map(([id, v]) => [
      id,
      withKnownTabs(withPageTabs(id, fromPreThreadNames(v))),
    ]),
  );
}

// Tab state saved before "chat" became "thread" names the old kinds
// (`sidechat`, `projectchat`), ids and fields; read it as the new ones.
const OLD_TAB_KINDS: Record<string, TabKind> = {
  sidechat: "sidethread",
  projectchat: "projectthread",
};
// Tabs save their label, so a tab saved before the rename keeps the old
// default name unless it's mapped here too.
const OLD_TAB_LABELS: Record<string, string> = {
  "Project chat": "Project thread",
  "Side chat": "Side thread",
  "Sub agents": "Sub-agents",
};
const OLD_TAB_FIELDS: [string, keyof WorkspaceTab][] = [
  ["sessionId", "threadId"],
  ["subSessionId", "subThreadId"],
  ["sideSessionId", "sideThreadId"],
];

function newTabId(id: unknown): unknown {
  if (id === "projectchat") return PROJECT_THREAD_TAB_ID;
  if (typeof id === "string" && id.startsWith("sidechat:"))
    return `sidethread:${id.slice("sidechat:".length)}`;
  return id;
}

export function fromPreThreadNames(
  v: Record<string, unknown>,
): PersistedTabState {
  const next: Record<string, unknown> = { ...v };
  if (!("threadTabs" in next) && "chatTabs" in next) {
    next.threadTabs = next.chatTabs;
    next.activeThreadTabId = next.activeChatTabId;
    delete next.chatTabs;
    delete next.activeChatTabId;
  }
  const tabs = (list: unknown) =>
    Array.isArray(list)
      ? list.map((raw: Record<string, unknown>) => {
          const tab: Record<string, unknown> = { ...raw, id: newTabId(raw.id) };
          if (typeof tab.kind === "string" && tab.kind in OLD_TAB_KINDS)
            tab.kind = OLD_TAB_KINDS[tab.kind];
          if (typeof tab.label === "string" && tab.label in OLD_TAB_LABELS)
            tab.label = OLD_TAB_LABELS[tab.label];
          for (const [old, field] of OLD_TAB_FIELDS) {
            if (old in tab && !(field in tab)) tab[field] = tab[old];
            delete tab[old];
          }
          return tab;
        })
      : list;
  next.threadTabs = tabs(next.threadTabs);
  next.panelTabs = tabs(next.panelTabs);
  next.activeThreadTabId = newTabId(next.activeThreadTabId);
  next.activePanelTabId = newTabId(next.activePanelTabId);
  return next as unknown as PersistedTabState;
}

// An HTML file's page used to be a "preview" tab. It gets the same new id each
// time it's read, until it's written.
export function withPageTabs(
  threadId: string,
  v: PersistedTabState,
): PersistedTabState {
  const ids = new Map<string, string>();
  const tabs = (list: WorkspaceTab[]) =>
    Array.isArray(list)
      ? list.map((tab): WorkspaceTab => {
          const { id, kind, path, label, trail, title, userTitle } = tab;
          if (kind !== "preview" || path === undefined) return tab;
          const newId = `browser:${threadId}:${path}`;
          ids.set(id, newId);
          return {
            id: newId,
            kind: "browser",
            path,
            label,
            trail,
            title,
            userTitle,
          };
        })
      : list;
  const active = (id: string) => ids.get(id) ?? id;
  return {
    ...v,
    panelTabs: tabs(v.panelTabs),
    threadTabs: tabs(v.threadTabs),
    activePanelTabId: v.activePanelTabId && active(v.activePanelTabId),
    activeThreadTabId: active(v.activeThreadTabId),
  };
}

function withKnownTabs(v: PersistedTabState): PersistedTabState {
  const next = { ...v };
  if (Array.isArray(v.threadTabs)) {
    next.threadTabs = v.threadTabs.filter(isKnownTab);
    if (!next.threadTabs.some((t) => t.id === v.activeThreadTabId)) {
      next.activeThreadTabId = PRIMARY_TAB_ID;
    }
  }
  if (Array.isArray(v.panelTabs)) {
    next.panelTabs = v.panelTabs.filter(isKnownTab);
    if (!next.panelTabs.some((t) => t.id === v.activePanelTabId)) {
      next.activePanelTabId = next.panelTabs[0]?.id ?? null;
    }
  }
  return next;
}

function savePersistedTabState(map: Record<string, PersistedTabState>) {
  localStorageJson.write(LS_KEYS.tabState, map);
}

// Tab changes (opening, switching, resizing the panel) persist often, and
// each write parses and rewrites the whole map in localStorage; so changes
// are kept here, per thread (`null`: forget it), and written in one go
// once they've stopped for a moment, or when the window closes. The write
// re-reads the stored map first, so another build's entries survive it.
const TAB_STATE_SAVE_MS = 500;
const pendingTabState = new Map<string, PersistedTabState | null>();
let tabStateTimer: ReturnType<typeof setTimeout> | undefined;

function queueTabStateWrite(id: string, value: PersistedTabState | null) {
  pendingTabState.set(id, value);
  clearTimeout(tabStateTimer);
  tabStateTimer = setTimeout(flushTabStateWrites, TAB_STATE_SAVE_MS);
}

export function flushTabStateWrites() {
  clearTimeout(tabStateTimer);
  if (pendingTabState.size === 0) return;
  const map = loadPersistedTabState();
  for (const [id, value] of pendingTabState) {
    if (value) map[id] = value;
    else delete map[id];
  }
  pendingTabState.clear();
  savePersistedTabState(map);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushTabStateWrites);
}

const persistedTabState = loadPersistedTabState();

// What's kept of the tabs of each thread that has some, besides the one on
// screen.
function savedTabs(
  s: Pick<AppStore, "panelStateByThread" | "threadTabsByThread">,
) {
  const ids = Object.keys({
    ...s.panelStateByThread,
    ...s.threadTabsByThread,
  });
  return ids.map((id) => {
    const saved: PersistedTabState = {
      ...(s.panelStateByThread[id] ?? {
        panelTabs: [],
        activePanelTabId: null,
      }),
      ...(s.threadTabsByThread[id] ?? {
        threadTabs: [PRIMARY_THREAD_TAB],
        activeThreadTabId: PRIMARY_TAB_ID,
      }),
    };
    return [id, saved] as const;
  });
}

/** The thread, other than the one on screen, that has a tab among its own. */
export function threadOfTab(
  s: Pick<
    AppStore,
    "activeThreadId" | "panelStateByThread" | "threadTabsByThread"
  >,
  tabId: string,
): string | undefined {
  return savedTabs(s).find(
    ([id, saved]) => id !== s.activeThreadId && tabAreaOf(saved, tabId),
  )?.[0];
}

function withSavedTabs(s: AppStore, id: string, next: PersistedTabState) {
  queueTabStateWrite(id, next);
  const { threadTabs, activeThreadTabId, ...panel } = next;
  return {
    panelStateByThread: { ...s.panelStateByThread, [id]: panel },
    threadTabsByThread: {
      ...s.threadTabsByThread,
      [id]: { threadTabs, activeThreadTabId },
    },
  };
}

/** Every tab of every thread, on screen or not. */
export function allTabs(
  s: Pick<
    AppStore,
    "threadTabs" | "panelTabs" | "panelStateByThread" | "threadTabsByThread"
  >,
): WorkspaceTab[] {
  return [
    ...s.threadTabs,
    ...s.panelTabs,
    ...savedTabs(s).flatMap(([, saved]) => [
      ...saved.panelTabs,
      ...saved.threadTabs,
    ]),
  ];
}

/** The shells that have a tab here. */
export function terminalTabIds(s: Parameters<typeof allTabs>[0]): string[] {
  const terminals = allTabs(s).filter((t) => t.kind === "terminal");
  return [...new Set(terminals.map((t) => t.id))];
}

export interface PanelSlice {
  settingsModalOpen: boolean;
  setSettingsModalOpen: (open: boolean) => void;
  // The panel Settings shows. It opens on the one `openSettings` asked for, else
  // Agents. A plain open (nav panel button, shortcut) resets it, so a hint's
  // panel doesn't stick to every later open.
  settingsPanel: PanelId;
  setSettingsPanel: (panel: PanelId) => void;
  // The card or row title to scroll into view on that panel, if any.
  settingsTarget: string | null;
  openSettings: (panel: PanelId, setting?: string) => void;
  // The Ctrl+K command palette (`app/AppCommandPalette.tsx`).
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  // Bumped to ask the main thread's message box for focus (the `/` shortcut
  // and the palette's "Focus message box"). `ThreadComposer` subscribes;
  // where none is mounted (no project, a Board-only board) nothing does.
  composerFocusRequest: number;
  requestComposerFocus: () => void;
  // Whether the right-hand side panel is shown — app-wide, not per
  // thread, and remembered across restarts as the default for new
  // threads. Existing threads restore their own saved value.
  sidePanelOpen: boolean;
  defaultSidePanelOpen: boolean;
  setSidePanelOpen: (open: boolean) => void;
  rightPanelWidth: number;
  defaultRightPanelWidth: number;
  setRightPanelWidth: (width: number) => void;
  panelTabs: WorkspaceTab[];
  activePanelTabId: string | null;
  panelStateByThread: Record<string, ThreadPanelState>;
  threadTabs: WorkspaceTab[];
  activeThreadTabId: string;
  // In-memory snapshot of every *other* thread's centre tabs, keyed by
  // thread id — same role as `panelStateByThread`, kept as a
  // separate map for the centre area's tabs. Populated/restored by `threadSlice`'s
  // `openThread`/`startNewThread`, seeded at startup from
  // `persistedTabState` so a previous run's sub-agent tabs reappear the
  // first time that thread is switched into, not just after this one
  // mutates its tabs again.
  threadTabsByThread: Record<string, ThreadTabsState>;
  // Opens a tab in the side area — or, if it's already open in either area,
  // activates it where it is.
  openPanelTab: (
    kind: PanelTabKind,
    opts?: {
      path?: string;
      label?: string;
      command?: string;
      /** Browser tabs: the address to open. */
      url?: string;
      /** Side threads: the one to open, which exists. Left out: a new one. */
      sideThreadId?: string;
    },
  ) => void;
  // Transcript text quoted into a side thread, by its side thread id, until
  // its `ThreadView` puts it in its message box and clears it. In memory
  // only, so a restart doesn't insert it again.
  sideThreadQuotes: Record<string, { text: string }>;
  // A transcript selection's Side thread button: quotes `text` into the thread
  // on screen's open side thread (the one showing, else the newest), or a new
  // one when it has none, and brings that tab forward.
  quoteInSideThread: (text: string) => void;
  clearSideThreadQuote: (sideThreadId: string) => void;
  // A terminal's own title (from its shell, or derived — see
  // `TerminalPanel`), and the user's name for a tab (`null` clears it,
  // bringing the automatic title back).
  setTabTitle: (id: string, title: string | undefined) => void;
  renameTab: (id: string, userTitle: string | null) => void;
  // A browser tab's page moved on, or got another size. The tab may be another
  // thread's: a page goes on loading while it's hidden.
  setBrowserTab: (
    id: string,
    page: Partial<Pick<WorkspaceTab, "url" | "title" | "trail" | "pageSize">>,
  ) => void;
  // Terminal tab id → a program is running in it (not idle at a prompt).
  // In memory only; `TerminalPanel` keeps it current.
  terminalRunning: Record<string, boolean>;
  setTerminalRunning: (id: string, running: boolean) => void;
  // The tab whose rename dialog is open (`TerminalRenameDialog`).
  renamingTabId: string | null;
  setRenamingTabId: (id: string | null) => void;
  // Same, for a sub-agent's transcript, opening in the centre area.
  openThreadTab: (subThreadId: string, label: string) => void;
  // Same, for a ```html block's preview or an `.html` file's page, always
  // opening in the side panel, which opens if it's collapsed. One that's
  // already open comes forward in whichever area it's in, and a file's reads
  // the file again.
  openPreviewTab: (source: PreviewSource) => void;
  // The agent's `open_file` tool (`followOpenedFiles`): opens `path` in `threadId`'s side panel — the
  // file's own tab, landing in Preview for Markdown, or in Source at
  // `line`. An HTML file opens as a page instead, unless there's a
  // `line`. For a thread that isn't on screen, it's added to that
  // thread's saved tabs, so it's there when it's next opened.
  openAgentFile: (threadId: string, path: string, line?: number) => void;
  // A plan proposal waiting on approval (`isPlanTabRequest`): opens (or
  // brings forward) `threadId`'s Plan tab, opening its side panel. For a
  // thread that isn't on screen, it goes into that thread's
  // saved tabs, so the plan is there, and the panel open, when it's next
  // opened.
  openPlanTab: (threadId: string) => void;
  // Adds a tab to the saved ones of a thread that isn't on screen, in front.
  openTabOffScreen: (threadId: string, tab: WorkspaceTab) => void;
  // An agent opened a Browser tab beside `threadId`, or closed one, wherever it
  // is. Like `openAgentFile`, whether or not that thread is on screen.
  openAgentsBrowserTab: (threadId: string, id: string, path?: string) => void;
  closeAgentsBrowserTab: (id: string) => void;
  // Both take a tab in either area.
  activateTab: (id: string) => void;
  closeTab: (id: string) => void;
  // Moves a tab to `index` in `area` (same area: a reorder) and activates it
  // there. A no-op for a thread's Agent tab outside the centre.
  moveTab: (id: string, area: TabArea, index: number) => void;
  // Closes the tab of a side thread or a sub-agent that's gone, whichever
  // thread's tabs it's in.
  closeThreadTabs: (threadId: string) => void;
  // Opens a tab for a shell that runs without one here (one opened on a
  // phone), in the side panel.
  openTerminalTab: (
    tab: Pick<WorkspaceTab, "id" | "label" | "title" | "userTitle">,
  ) => void;
  // Closes the tab of a shell that was ended from elsewhere, whichever
  // thread's tabs it's in.
  closeTerminalTab: (terminalId: string) => void;
  // What the host says a shell is named and numbered, in whichever tabs.
  syncTerminalTab: (
    terminalId: string,
    patch: Partial<Pick<WorkspaceTab, "label" | "userTitle">>,
  ) => void;
  // Removes the tabs that match, whichever thread's they are. What they keep
  // running is the caller's to end (`endTabs`).
  dropTabs: (isOf: (tab: WorkspaceTab) => boolean) => void;
  // Drops a deleted thread's saved panel-/thread-tab snapshots, both the
  // in-memory maps and their disk-persisted entry (`threadSlice.forgetThread`).
  forgetThreadPanelState: (threadId: string) => void;
  // Writes the active thread's panel preferences and tabs to disk,
  // keyed by its id. Unsent threads are not listed and cannot be restored.
  // Called after panel/tab changes and from `startDraft` to
  // catch state set before the first message.
  persistActiveThreadTabState: () => void;
}

export const panelSlice: StateCreator<AppStore, [], [], PanelSlice> = (
  set,
  get,
) => ({
  settingsModalOpen: false,
  setSettingsModalOpen: (open) =>
    set(
      open
        ? {
            settingsModalOpen: true,
            settingsPanel: "agents",
            settingsTarget: null,
          }
        : { settingsModalOpen: false },
    ),
  settingsPanel: "agents",
  setSettingsPanel: (panel) => set({ settingsPanel: panel }),
  settingsTarget: null,
  openSettings: (panel, setting) =>
    set({
      settingsPanel: panel,
      settingsTarget: setting ?? null,
      settingsModalOpen: true,
    }),
  commandPaletteOpen: false,
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  composerFocusRequest: 0,
  requestComposerFocus: () =>
    set((s) => ({ composerFocusRequest: s.composerFocusRequest + 1 })),
  sidePanelOpen: localStorageJson.read<boolean>(LS_KEYS.sidePanelOpen, true),
  defaultSidePanelOpen: localStorageJson.read<boolean>(
    LS_KEYS.sidePanelOpen,
    true,
  ),
  setSidePanelOpen: (open) => {
    const s = get();
    if (s.sidePanelOpen === open && s.defaultSidePanelOpen === open) return;
    localStorageJson.write(LS_KEYS.sidePanelOpen, open);
    set({ sidePanelOpen: open, defaultSidePanelOpen: open });
    get().persistActiveThreadTabState();
  },
  rightPanelWidth: readPersistedResizableWidth(
    LS_KEYS.rightPanelWidth,
    360,
    240,
    Number.POSITIVE_INFINITY,
  ),
  defaultRightPanelWidth: readPersistedResizableWidth(
    LS_KEYS.rightPanelWidth,
    360,
    240,
    Number.POSITIVE_INFINITY,
  ),
  setRightPanelWidth: (width) => {
    if (!Number.isFinite(width) || width < 240) return;
    const s = get();
    if (s.rightPanelWidth === width && s.defaultRightPanelWidth === width)
      return;
    localStorage.setItem(LS_KEYS.rightPanelWidth, String(width));
    persistResizableWidth(LS_KEYS.rightPanelWidth, width);
    set({ rightPanelWidth: width, defaultRightPanelWidth: width });
    get().persistActiveThreadTabState();
  },
  // Starts empty/primary-only before `initializeStartupThread` restores
  // the last active thread into these top-level fields.
  panelTabs: [],
  activePanelTabId: null,
  panelStateByThread: Object.fromEntries(
    Object.entries(persistedTabState).map(([id, v]) => [
      id,
      {
        panelTabs: v.panelTabs,
        activePanelTabId: v.activePanelTabId,
        sidePanelOpen: v.sidePanelOpen,
        rightPanelWidth: v.rightPanelWidth,
      },
    ]),
  ),
  threadTabs: [PRIMARY_THREAD_TAB],
  activeThreadTabId: "primary",
  threadTabsByThread: Object.fromEntries(
    Object.entries(persistedTabState).map(([id, v]) => [
      id,
      { threadTabs: v.threadTabs, activeThreadTabId: v.activeThreadTabId },
    ]),
  ),
  sideThreadQuotes: {},

  quoteInSideThread: (text) => {
    const s = get();
    const main = s.activeThreadId;
    if (!main) return;
    const isOpen = (t: WorkspaceTab | undefined) =>
      t?.kind === "sidethread" && t.threadId === main && !!t.sideThreadId;
    const all = [...s.threadTabs, ...s.panelTabs];
    const showing = [s.activePanelTabId, s.activeThreadTabId]
      .map((id) => all.find((t) => t.id === id))
      .find(isOpen);
    let tab = showing ?? all.filter(isOpen).pop();
    if (tab) {
      get().activateTab(tab.id);
    } else {
      get().openPanelTab("sidethread");
      tab = get().panelTabs.find((t) => t.id === get().activePanelTabId);
    }
    const side = tab?.sideThreadId;
    if (!side) return;
    set((st) => ({
      sideThreadQuotes: { ...st.sideThreadQuotes, [side]: { text } },
    }));
  },

  clearSideThreadQuote: (sideThreadId) =>
    set((s) => {
      if (!(sideThreadId in s.sideThreadQuotes)) return s;
      const { [sideThreadId]: _, ...rest } = s.sideThreadQuotes;
      return { sideThreadQuotes: rest };
    }),

  openPanelTab: (kind, opts) => {
    // Each pick is a new side thread, for the thread on screen; a still-unsent
    // new thread has nothing to ask about yet.
    if (kind === "sidethread") {
      const main = get().activeThreadId;
      if (!main) return;
      const id = opts?.sideThreadId
        ? `sidethread:${opts.sideThreadId}`
        : panelTabIdFor("sidethread");
      const tab: WorkspaceTab = {
        id,
        kind,
        threadId: main,
        sideThreadId: id.slice("sidethread:".length),
        label: "Side thread",
      };
      set((s) => ({ panelTabs: [...s.panelTabs, tab], activePanelTabId: id }));
      get().setSidePanelOpen(true);
      get().persistActiveThreadTabState();
      return;
    }
    const id =
      kind === "file" || kind === "action" || kind === "bgterminal"
        ? panelTabIdFor(kind, opts?.path)
        : panelTabIdFor(kind);
    if (tabAreaOf(get(), id)) {
      get().activateTab(id);
      return;
    }
    const defaultLabels: Record<PanelTabKind, string> = {
      filetree: "Files",
      subagents: "Sub-agents",
      terminal: `Terminal ${
        [...get().threadTabs, ...get().panelTabs].filter(
          (t) => t.kind === "terminal",
        ).length + 1
      }`,
      file: opts?.label ?? "file",
      actions: "Actions",
      action: opts?.label ?? "action",
      bgterminal: opts?.label ?? "Background terminal",
      sidethread: "Side thread",
      diff: "Diff",
      plan: "Plan",
      browser: "Browser",
    };
    const tab: WorkspaceTab = {
      id,
      kind,
      path: opts?.path,
      command: opts?.command,
      url: opts?.url,
      label: opts?.label ?? defaultLabels[kind],
    };
    set((s) => {
      const next = {
        ...s,
        panelTabs: [...s.panelTabs, tab],
        activePanelTabId: id,
      };
      return {
        panelTabs: next.panelTabs,
        activePanelTabId: id,
        activePath: activePathFor(next, "side"),
      };
    });
    get().setSidePanelOpen(true);
    get().persistActiveThreadTabState();
  },

  openAgentFile: (threadId, path, line) => {
    const name = fileName(path);
    const isPage = !line && opensAsPage(path);
    set((s) => ({
      fileViewModes: {
        ...s.fileViewModes,
        // An SVG opens as its image, whatever Markdown last used.
        [path]: line
          ? "source"
          : isSvgFile(path)
            ? "preview"
            : s.defaultFileViewMode,
      },
    }));
    if (get().activeThreadId === threadId) {
      void get().openFile(
        path,
        name,
        line ? { startLine: line, endLine: line } : undefined,
      );
      return;
    }
    const saved = [
      ...(get().panelStateByThread[threadId]?.panelTabs ?? []),
      ...(get().threadTabsByThread[threadId]?.threadTabs ?? []),
    ];
    const open = isPage ? saved.find(isPageOf(path)) : undefined;
    if (open) {
      const { id } = open;
      get().setBrowserTab(id, { trail: undefined, title: undefined });
      reopenFilePage(id, path);
    }
    const tab: WorkspaceTab = isPage
      ? (open ?? newPageTab(path))
      : { id: panelTabIdFor("file", path), kind: "file", path, label: name };
    const { id } = tab;
    set((s) => {
      const panel = s.panelStateByThread[threadId] ?? {
        panelTabs: [],
        activePanelTabId: null,
      };
      const thread = s.threadTabsByThread[threadId] ?? {
        threadTabs: [PRIMARY_THREAD_TAB],
        activeThreadTabId: PRIMARY_TAB_ID,
      };
      const next = thread.threadTabs.some((t) => t.id === id)
        ? { panel, thread: { ...thread, activeThreadTabId: id } }
        : {
            panel: {
              panelTabs: panel.panelTabs.some((t) => t.id === id)
                ? panel.panelTabs
                : [...panel.panelTabs, tab],
              activePanelTabId: id,
            } satisfies ThreadPanelState,
            thread,
          };
      if (getThread(threadId)) {
        queueTabStateWrite(threadId, { ...next.panel, ...next.thread });
      }
      return {
        panelStateByThread: {
          ...s.panelStateByThread,
          [threadId]: next.panel,
        },
        threadTabsByThread: {
          ...s.threadTabsByThread,
          [threadId]: next.thread,
        },
      };
    });
  },

  openPlanTab: (threadId) => {
    if (get().activeThreadId === threadId) {
      get().openPanelTab("plan");
      return;
    }
    get().openTabOffScreen(threadId, {
      id: panelTabIdFor("plan"),
      kind: "plan",
      label: "Plan",
    });
  },

  openTabOffScreen: (threadId, tab) =>
    set((s) => {
      const { panel, thread } = withTabInFront(s, threadId, tab);
      if (getThread(threadId)) {
        queueTabStateWrite(threadId, { ...panel, ...thread });
      }
      return {
        panelStateByThread: { ...s.panelStateByThread, [threadId]: panel },
        threadTabsByThread: { ...s.threadTabsByThread, [threadId]: thread },
      };
    }),

  openAgentsBrowserTab: (threadId, id, path) => {
    const label = path === undefined ? "Browser" : fileName(path);
    const tab: WorkspaceTab = { id, kind: "browser", path, label };
    if (get().activeThreadId !== threadId) {
      get().openTabOffScreen(threadId, tab);
      return;
    }
    set((s) => ({ panelTabs: [...s.panelTabs, tab] }));
    // Opens the panel and saves the tabs, too.
    get().activateTab(id);
  },

  openThreadTab: (subThreadId, label) => {
    const id = `subagent:${subThreadId}`;
    if (tabAreaOf(get(), id)) {
      get().activateTab(id);
      return;
    }
    set((s) => ({
      threadTabs: [
        ...s.threadTabs,
        { id, kind: "subagent", subThreadId, label },
      ],
      activeThreadTabId: id,
    }));
    get().persistActiveThreadTabState();
  },

  openPreviewTab: (source) => {
    const tab: WorkspaceTab =
      "html" in source
        ? {
            id: `preview:${hashText(source.html)}`,
            kind: "preview",
            html: source.html,
            label: source.label ?? "Preview",
          }
        : newPageTab(source.path, source.label);
    const { threadTabs, panelTabs } = get();
    const isSame =
      "html" in source
        ? (t: WorkspaceTab) => t.id === tab.id
        : isPageOf(source.path);
    const open = [...threadTabs, ...panelTabs].find(isSame);
    if (!open) {
      set((s) => ({ panelTabs: [...s.panelTabs, tab] }));
    } else if (open.path !== undefined) {
      get().setBrowserTab(open.id, { trail: undefined, title: undefined });
      reopenFilePage(open.id, open.path);
    }
    // Opens the panel and saves the tabs, too.
    get().activateTab(open?.id ?? tab.id);
  },

  activateTab: (id) => {
    // A tool tab brought forward in a closed side panel opens the panel.
    if (tabAreaOf(get(), id) === "side") get().setSidePanelOpen(true);
    set((s) => {
      const area = tabAreaOf(s, id);
      if (!area) return s;
      const next =
        area === "center"
          ? { ...s, activeThreadTabId: id }
          : { ...s, activePanelTabId: id };
      return {
        activeThreadTabId: next.activeThreadTabId,
        activePanelTabId: next.activePanelTabId,
        activePath: activePathFor(next, area),
      };
    });
    get().persistActiveThreadTabState();
  },

  closeTab: (id) => {
    const tab = [...get().threadTabs, ...get().panelTabs].find(
      (t) => t.id === id,
    );
    // Closing a terminal ends its shell and forgets its saved output, and
    // closing a browser tab ends its page; a thread switch leaves both be.
    endTabs(
      [...get().threadTabs, ...get().panelTabs].filter((t) => t.id === id),
      true,
    );
    set((s) => withoutTabs(s, (t) => t.id === id));
    get().persistActiveThreadTabState();
    // A side thread is thrown away with its tab.
    const side = tab?.kind === "sidethread" ? tab.sideThreadId : undefined;
    if (side) void deleteThread(side).catch(() => {});
  },

  setTabTitle: (id, title) => {
    const update = (tabs: WorkspaceTab[]) =>
      tabs.some((t) => t.id === id && t.title !== title)
        ? tabs.map((t) => (t.id === id ? { ...t, title } : t))
        : tabs;
    const s = get();
    const threadTabs = update(s.threadTabs);
    const panelTabs = update(s.panelTabs);
    if (threadTabs === s.threadTabs && panelTabs === s.panelTabs) return;
    set({ threadTabs, panelTabs });
    get().persistActiveThreadTabState();
  },

  renameTab: (id, userTitle) => {
    const name = userTitle?.trim() || undefined;
    const update = (tabs: WorkspaceTab[]) =>
      tabs.map((t) => (t.id === id ? { ...t, userTitle: name } : t));
    set((s) => ({
      threadTabs: update(s.threadTabs),
      panelTabs: update(s.panelTabs),
    }));
    get().persistActiveThreadTabState();
    const s = get();
    const tab = [...s.threadTabs, ...s.panelTabs].find((t) => t.id === id);
    if (tab?.kind === "terminal") saveTerminalName(id, name);
  },

  setBrowserTab: (id, page) => {
    const keys = Object.keys(page) as (keyof typeof page)[];
    const isStale = (t: WorkspaceTab) =>
      t.id === id &&
      keys.some((key) => JSON.stringify(t[key]) !== JSON.stringify(page[key]));
    const update = (tabs: WorkspaceTab[]) =>
      tabs.map((t) => (isStale(t) ? { ...t, ...page } : t));
    const s = get();
    if ([...s.threadTabs, ...s.panelTabs].some(isStale)) {
      set({
        threadTabs: update(s.threadTabs),
        panelTabs: update(s.panelTabs),
      });
      get().persistActiveThreadTabState();
      return;
    }
    // The open thread's saved copy is written with it, above.
    const owner = [
      ...Object.entries(s.panelStateByThread).map(
        ([threadId, v]) => [threadId, v.panelTabs] as const,
      ),
      ...Object.entries(s.threadTabsByThread).map(
        ([threadId, v]) => [threadId, v.threadTabs] as const,
      ),
    ].find(
      ([threadId, tabs]) =>
        threadId !== s.activeThreadId && tabs?.some(isStale),
    )?.[0];
    if (owner === undefined) return;
    const panel = s.panelStateByThread[owner] ?? {
      panelTabs: [],
      activePanelTabId: null,
    };
    const thread = s.threadTabsByThread[owner] ?? {
      threadTabs: [PRIMARY_THREAD_TAB],
      activeThreadTabId: PRIMARY_TAB_ID,
    };
    const next = {
      panel: { ...panel, panelTabs: update(panel.panelTabs) },
      thread: { ...thread, threadTabs: update(thread.threadTabs) },
    };
    if (getThread(owner)) {
      queueTabStateWrite(owner, { ...next.panel, ...next.thread });
    }
    set({
      panelStateByThread: { ...s.panelStateByThread, [owner]: next.panel },
      threadTabsByThread: { ...s.threadTabsByThread, [owner]: next.thread },
    });
  },

  terminalRunning: {},
  setTerminalRunning: (id, running) =>
    set((s) => {
      if (!!s.terminalRunning[id] === running) return s;
      const next = { ...s.terminalRunning };
      if (running) next[id] = true;
      else delete next[id];
      return { terminalRunning: next };
    }),

  renamingTabId: null,
  setRenamingTabId: (id) => set({ renamingTabId: id }),

  moveTab: (id, area, index) => {
    set((s) => {
      const from = tabAreaOf(s, id);
      if (!from || (area !== "center" && !canLeaveCentre(s, id))) return s;
      const source = from === "center" ? s.threadTabs : s.panelTabs;
      const fromIdx = source.findIndex((t) => t.id === id);
      const tab = source[fromIdx];
      const threadTabs = s.threadTabs.filter((t) => t.id !== id);
      const panelTabs = s.panelTabs.filter((t) => t.id !== id);
      const dest = area === "center" ? threadTabs : panelTabs;
      dest.splice(Math.max(0, Math.min(index, dest.length)), 0, tab);
      const next: TabState = {
        threadTabs,
        panelTabs,
        activeThreadTabId: s.activeThreadTabId,
        activePanelTabId: s.activePanelTabId,
      };
      if (area === "center") next.activeThreadTabId = id;
      else next.activePanelTabId = id;
      // Moved out of the area it was active in — that area falls back to
      // the tab beside where it was.
      if (from !== area) {
        if (from === "center" && s.activeThreadTabId === id) {
          next.activeThreadTabId =
            nextActive(threadTabs, fromIdx, "center") ?? PRIMARY_TAB_ID;
        } else if (from === "side" && s.activePanelTabId === id) {
          next.activePanelTabId = nextActive(panelTabs, fromIdx, "side");
        }
      }
      return { ...next, activePath: activePathFor(next, area) };
    });
    get().persistActiveThreadTabState();
  },

  openTerminalTab: (tab) => {
    if (tabAreaOf(get(), tab.id)) {
      get().activateTab(tab.id);
      return;
    }
    set((s) => ({
      panelTabs: [
        ...s.panelTabs,
        { ...tab, kind: "terminal", isFromElsewhere: true },
      ],
    }));
    // Opens the panel and saves the tabs, too.
    get().activateTab(tab.id);
    get().setSidePanelOpen(true);
  },

  closeTerminalTab: (terminalId) => {
    const isIt = (t: WorkspaceTab) =>
      t.kind === "terminal" && t.id === terminalId;
    const all = allTabs(get());
    if (!all.some(isIt)) return;
    // Its xterm goes too.
    endTabs(all.filter(isIt).slice(0, 1), true);
    get().dropTabs(isIt);
  },

  syncTerminalTab: (terminalId, patch) => {
    const update = (tabs: WorkspaceTab[]) =>
      tabs.some((t) => t.id === terminalId)
        ? tabs.map((t) => (t.id === terminalId ? { ...t, ...patch } : t))
        : tabs;
    const s = get();
    set({
      threadTabs: update(s.threadTabs),
      panelTabs: update(s.panelTabs),
    });
    get().persistActiveThreadTabState();
    // And in the tabs of threads that aren't on screen.
    for (const [id, saved] of savedTabs(get())) {
      const threadTabs = update(saved.threadTabs);
      const panelTabs = update(saved.panelTabs);
      if (threadTabs === saved.threadTabs && panelTabs === saved.panelTabs) {
        continue;
      }
      set((s) => withSavedTabs(s, id, { ...saved, threadTabs, panelTabs }));
    }
  },

  closeThreadTabs: (threadId) =>
    get().dropTabs(
      (t) => t.sideThreadId === threadId || t.subThreadId === threadId,
    ),

  closeAgentsBrowserTab: (id) => {
    closeBrowserPage(id);
    get().dropTabs((t) => t.id === id);
  },

  dropTabs: (isOf) => {
    set((s) => withoutTabs(s, isOf));
    get().persistActiveThreadTabState();
    // And in the tabs of threads that aren't on screen.
    for (const [id, saved] of savedTabs(get())) {
      const { left, removed } = tabsLeft(saved, isOf);
      if (removed.length === 0) continue;
      set((s) => withSavedTabs(s, id, { ...saved, ...left }));
    }
  },

  forgetThreadPanelState: (threadId) => {
    // Its terminals (the backend drops their saved output) and browser pages
    // end with it.
    {
      const s = get();
      const tabs = [
        ...(s.panelStateByThread[threadId]?.panelTabs ?? []),
        ...(s.threadTabsByThread[threadId]?.threadTabs ?? []),
        ...(s.activeThreadId === threadId
          ? [...s.panelTabs, ...s.threadTabs]
          : []),
      ];
      endTabs(tabs);
    }
    set((s) => {
      const panelStateByThread = { ...s.panelStateByThread };
      const threadTabsByThread = { ...s.threadTabsByThread };
      delete panelStateByThread[threadId];
      delete threadTabsByThread[threadId];
      return {
        panelStateByThread,
        threadTabsByThread,
      };
    });
    queueTabStateWrite(threadId, null);
    removePersistedResizableWidth(rightPanelWidthStorageKey(threadId));
  },

  persistActiveThreadTabState: () => {
    const s = get();
    const id = s.activeThreadId;
    if (!id || !getThread(id)) return;
    queueTabStateWrite(id, {
      panelTabs: s.panelTabs,
      activePanelTabId: s.activePanelTabId,
      sidePanelOpen: s.sidePanelOpen,
      rightPanelWidth: s.rightPanelWidth,
      threadTabs: s.threadTabs,
      activeThreadTabId: s.activeThreadTabId,
    });
    set((state) => ({
      panelStateByThread: {
        ...state.panelStateByThread,
        [id]: {
          panelTabs: state.panelTabs,
          activePanelTabId: state.activePanelTabId,
          sidePanelOpen: state.sidePanelOpen,
          rightPanelWidth: state.rightPanelWidth,
        },
      },
      threadTabsByThread: {
        ...state.threadTabsByThread,
        [id]: {
          threadTabs: state.threadTabs,
          activeThreadTabId: state.activeThreadTabId,
        },
      },
    }));
  },
});
