import { VStack } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import {
  Activity,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { HtmlPreviewContext } from "@/ui/htmlPreviewContext";
import { RunCommandContext } from "@/ui/markdownContexts";
import { useThreads } from "../../data/threads";
import { useAppStore, type WorkspaceTab } from "../../store";
import {
  PRIMARY_THREAD_TAB,
  type TabArea,
  type ThreadPanelState,
  type ThreadTabsState,
  withProjectThreadTab,
} from "../../store/panelSlice";
import BoardTab from "../board/BoardTab";
import { ProjectThread } from "../board/ProjectThreadTab";
import { useHtmlPreviewActions } from "../preview/useHtmlPreviewActions";
import ThreadStreamKeeper from "../thread/ThreadStreamKeeper";
import { KeptThread, TAB_KINDS } from "./tabKinds";

// A "keep-mounted-per-tab" tab's content can't live under the panel showing
// it: dragging the tab to the other area would unmount it there and mount it
// afresh here, killing a terminal's shell or a thread's live stream. Instead
// `TabContentHost` (mounted once, in `App`) portals each such tab's content
// into a detached element of its own, and whichever area holds the tab
// adopts that element into a `TabSlot` — moving a tab just moves the DOM
// node, React never sees a remount.
const elements = new Map<string, HTMLDivElement>();

function tabElement(id: string): HTMLDivElement {
  let el = elements.get(id);
  if (!el) {
    el = document.createElement("div");
    el.style.height = "100%";
    elements.set(id, el);
  }
  return el;
}

// Which keep-mounted tabs a `TabSlot` is showing right now, for
// `TabContentHost` to pause the rest (`pauseWhenHidden`). Reported by the
// slots, since each area decides what it shows (its active tab, the side
// panel's picker); a tab no slot has adopted counts as hidden.
const shownTabs = new Set<string>();
const shownListeners = new Set<() => void>();
let shownVersion = 0;

function setTabShown(id: string, shown: boolean) {
  if (shownTabs.has(id) === shown) return;
  if (shown) shownTabs.add(id);
  else shownTabs.delete(id);
  shownVersion++;
  for (const listener of shownListeners) listener();
}

function subscribeShown(listener: () => void) {
  shownListeners.add(listener);
  return () => shownListeners.delete(listener);
}

const getShownVersion = () => shownVersion;

// A pausable tab's content, inside `<Activity>`: hidden, React keeps its
// state and DOM but stops rendering it and unmounts its effects (a terminal
// detaches, see `attachTerminalSession`); shown, they mount again, after
// the slot is visible, so a terminal measures a real size.
function Pausable({ id, children }: { id: string; children: ReactNode }) {
  useSyncExternalStore(subscribeShown, getShownVersion);
  return (
    <Activity mode={shownTabs.has(id) ? "visible" : "hidden"}>
      {children}
    </Activity>
  );
}

const styles = stylex.create({
  slot: { height: "100%", minHeight: 0 },
  hidden: { display: "none" },
});

const keepsMounted = (t: WorkspaceTab) =>
  TAB_KINDS[t.kind].mountMode === "keep-mounted-per-tab";

// The tabs of a kept thread (see `useKeptThreads`) drawn from kept
// slots: a thread's primary tab, and a board's primary tab (the Board) and its
// project thread tab.
type KeptPart = "primary" | "projectthread";

// The element (and `Pausable`) id of a kept thread's part.
const keptSlotId = (threadId: string, part: KeptPart) =>
  `${part === "primary" ? "thread" : "projectthread"}:${threadId}`;

interface KeptThreadParts {
  id: string;
  projectRoot: string | null;
  isBoard: boolean;
  /** Which area each of its parts sits in: the live tabs for the open
   * thread, its saved tabs for the others, so a hidden part stays in
   * the area it was last shown in and never moves in the DOM (a move
   * resets its scroll position). */
  areas: Record<KeptPart, TabArea | null>;
}

type TabState = Pick<
  ThreadTabsState & ThreadPanelState,
  "threadTabs" | "panelTabs"
>;

// The recently opened threads kept mounted (the store's `keptThreads`,
// minus any since deleted), and the open thread's id if it's one of
// them. A kept thread's content lives in elements of its own
// (`keptSlotId`) instead of its tabs', so switching between kept
// threads only changes which elements are shown: nothing remounts,
// and each keeps its scroll position. Any other thread (a new thread,
// one not opened since its first message) uses its tabs' elements,
// restarted per switch.
function useKeptThreads() {
  const keptIds = useAppStore((s) => s.keptThreads);
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const threadTabs = useAppStore((s) => s.threadTabs);
  const panelTabs = useAppStore((s) => s.panelTabs);
  const savedThread = useAppStore((s) => s.threadTabsByThread);
  const savedPanel = useAppStore((s) => s.panelStateByThread);
  const threads = useThreads();
  const kept = keptIds.flatMap((id): KeptThreadParts[] => {
    const thread = threads.find((c) => c.id === id);
    if (!thread) return [];
    const isBoard = thread.role === "project";
    let tabs: TabState = { threadTabs, panelTabs };
    if (id !== activeThreadId) {
      const saved = { panel: savedPanel[id], thread: savedThread[id] };
      const restored = isBoard
        ? withProjectThreadTab(saved.panel, saved.thread)
        : saved;
      tabs = {
        threadTabs: restored.thread?.threadTabs ?? [PRIMARY_THREAD_TAB],
        panelTabs: restored.panel?.panelTabs ?? [],
      };
    }
    const areaOf = (kind: KeptPart): TabArea | null =>
      tabs.threadTabs.some((t) => t.kind === kind)
        ? "center"
        : tabs.panelTabs.some((t) => t.kind === kind)
          ? "side"
          : null;
    return [
      {
        id,
        projectRoot: thread.projectRoot,
        isBoard,
        areas: {
          primary: areaOf("primary") ?? "center",
          projectthread: isBoard ? areaOf("projectthread") : null,
        },
      },
    ];
  });
  const activeKept =
    activeThreadId && kept.some((c) => c.id === activeThreadId)
      ? activeThreadId
      : null;
  return { kept, activeKept };
}

// Whether a tab's own element is set aside for its kept thread's.
const drawnByKept = (t: WorkspaceTab, activeKept: string | null) =>
  !!activeKept && (t.kind === "primary" || t.kind === "projectthread");

// The parts a kept thread has: a thread's transcript; a board's board
// and project thread.
function keptParts(c: KeptThreadParts): KeptPart[] {
  return c.isBoard ? ["primary", "projectthread"] : ["primary"];
}

function KeptPartContent({
  thread: c,
  part,
}: {
  thread: KeptThreadParts;
  part: KeptPart;
}) {
  if (part === "projectthread" && c.projectRoot)
    return (
      <ProjectThread
        threadId={c.id}
        projectRoot={c.projectRoot}
        compact={c.areas.projectthread === "side"}
      />
    );
  if (c.isBoard)
    return c.projectRoot && <BoardTab projectRoot={c.projectRoot} />;
  return <KeptThread threadId={c.id} projectRoot={c.projectRoot} />;
}

export function TabContentHost() {
  const threadTabs = useAppStore((s) => s.threadTabs);
  const panelTabs = useAppStore((s) => s.panelTabs);
  const viewEpoch = useAppStore((s) => s.viewEpoch);
  // Same gate as `CenterPanel`'s empty state — nothing to show tabs for.
  const ready = useAppStore((s) => !!s.activeThreadId || s.draft !== null);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  // The run button on a transcript's shell code blocks: a new terminal tab
  // with the command typed at the prompt, waiting for Enter.
  const openInTerminal = useCallback(
    (command: string) => openPanelTab("terminal", { command }),
    [openPanelTab],
  );
  // A transcript's ```html previews: Open in a tab, Save as file.
  const previewActions = useHtmlPreviewActions();

  const { kept, activeKept } = useKeptThreads();

  // A kept thread's primary and project thread tabs are drawn by its
  // kept parts below instead.
  const tabs = ready
    ? [...threadTabs, ...panelTabs].filter(
        (t) => keepsMounted(t) && !drawnByKept(t, activeKept),
      )
    : [];

  // Drop the elements of tabs (and kept threads) that have closed — their
  // portals unmounted in this same commit.
  useEffect(() => {
    const open = new Set([
      ...tabs.map((t) => t.id),
      ...kept.flatMap((c) => keptParts(c).map((p) => keptSlotId(c.id, p))),
    ]);
    for (const [id, el] of elements) {
      if (open.has(id)) continue;
      el.remove();
      elements.delete(id);
    }
  });

  return (
    <RunCommandContext.Provider value={openInTerminal}>
      <HtmlPreviewContext.Provider value={previewActions}>
        {tabs.map((tab) =>
          createPortal(
            TAB_KINDS[tab.kind].pauseWhenHidden ? (
              <>
                {TAB_KINDS[tab.kind].keepAlive?.(tab)}
                <Pausable id={tab.id}>
                  {TAB_KINDS[tab.kind].render(tab)}
                </Pausable>
              </>
            ) : (
              TAB_KINDS[tab.kind].render(tab)
            ),
            tabElement(tab.id),
            // The primary thread restarts per thread switch (bumping
            // `viewEpoch`) — not per id, so a new
            // thread getting its id on its first message doesn't remount it.
            // Same for a project's thread tab, whose id every board shares.
            tab.kind === "primary" || tab.kind === "projectthread"
              ? `${tab.id}:${viewEpoch}`
              : tab.id,
          ),
        )}
        {kept.map((c) => (
          <ThreadStreamKeeper key={c.id} threadId={c.id} />
        ))}
        {kept.flatMap((c) =>
          keptParts(c).map((part) =>
            createPortal(
              <Pausable id={keptSlotId(c.id, part)}>
                <KeptPartContent thread={c} part={part} />
              </Pausable>,
              tabElement(keptSlotId(c.id, part)),
              keptSlotId(c.id, part),
            ),
          ),
        )}
      </HtmlPreviewContext.Provider>
    </RunCommandContext.Provider>
  );
}

// Adopts tab `id`'s element from `TabContentHost`. A layout effect, so the
// element is attached before the content's own (passive) mount effects run —
// a terminal measures its container when it opens.
function TabSlot({ id, visible }: { id: string; visible: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = ref.current;
    if (!slot) return;
    const el = tabElement(id);
    slot.appendChild(el);
    return () => {
      if (el.parentNode === slot) slot.removeChild(el);
    };
  }, [id]);
  useLayoutEffect(() => {
    setTabShown(id, visible);
    return () => setTabShown(id, false);
  }, [id, visible]);
  return <VStack ref={ref} xstyle={visible ? styles.slot : styles.hidden} />;
}

// One area's tab content: every keep-mounted tab's slot (only the active one
// visible) plus the active tab's content if it's an "active-only" kind.
export function TabBody({
  tabs,
  activeId,
  area,
  hidden = false,
}: {
  tabs: WorkspaceTab[];
  activeId: string | null;
  /** Which area this is: it also holds the slots of the kept
   * threads' parts that sit in it (`useKeptThreads`), all hidden but the
   * open thread's, while the matching tab is active. */
  area: TabArea;
  /** Hide every tab, e.g. while the side panel shows its tab picker. */
  hidden?: boolean;
}) {
  const { kept, activeKept } = useKeptThreads();
  const active = tabs.find((t) => t.id === activeId) ?? null;
  const slots = tabs
    .filter((t) => keepsMounted(t) && !drawnByKept(t, activeKept))
    .map((t) => ({ id: t.id, visible: t.id === activeId && !hidden }));
  for (const c of kept) {
    for (const part of keptParts(c)) {
      if (c.areas[part] !== area) continue;
      slots.push({
        id: keptSlotId(c.id, part),
        visible: !hidden && c.id === activeKept && active?.kind === part,
      });
    }
  }
  return (
    <>
      {/* Id order, not tab order: reordering tabs (or switching threads) then
          never moves a slot in the DOM, which would detach the visible one
          and reset its scroll position. */}
      {slots
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((slot) => (
          <TabSlot key={slot.id} id={slot.id} visible={slot.visible} />
        ))}
      {!hidden &&
        active &&
        !keepsMounted(active) &&
        TAB_KINDS[active.kind].render(active)}
    </>
  );
}
