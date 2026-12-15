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
import { useConversations } from "../../data/conversations";
import { useAppStore, type WorkspaceTab } from "../../store";
import {
  type ConversationChatState,
  type ConversationPanelState,
  PRIMARY_CHAT_TAB,
  type TabArea,
  withProjectChatTab,
} from "../../store/panelSlice";
import BoardTab from "../board/BoardTab";
import { ProjectChat } from "../board/ProjectChatTab";
import ChatStreamKeeper from "../chat/ChatStreamKeeper";
import { useHtmlPreviewActions } from "../preview/useHtmlPreviewActions";
import { KeptChat, TAB_KINDS } from "./tabKinds";

// A "keep-mounted-per-tab" tab's content can't live under the panel showing
// it: dragging the tab to the other area would unmount it there and mount it
// afresh here, killing a terminal's shell or a chat's live stream. Instead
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

// The tabs of a kept conversation (see `useKeptChats`) drawn from kept
// slots: a chat's primary tab, and a board's primary tab (the Board) and its
// project chat tab.
type KeptPart = "primary" | "projectchat";

// The element (and `Pausable`) id of a kept conversation's part.
const keptSlotId = (sessionId: string, part: KeptPart) =>
  `${part === "primary" ? "chat" : "projectchat"}:${sessionId}`;

interface KeptConversation {
  id: string;
  projectRoot: string | null;
  isBoard: boolean;
  /** Which area each of its parts sits in: the live tabs for the open
   * conversation, its saved tabs for the others, so a hidden part stays in
   * the area it was last shown in and never moves in the DOM (a move
   * resets its scroll position). */
  areas: Record<KeptPart, TabArea | null>;
}

type TabState = Pick<
  ConversationChatState & ConversationPanelState,
  "chatTabs" | "panelTabs"
>;

// The recently opened conversations kept mounted (the store's `keptChats`,
// minus any since deleted), and the open conversation's id if it's one of
// them. A kept conversation's content lives in elements of its own
// (`keptSlotId`) instead of its tabs', so switching between kept
// conversations only changes which elements are shown: nothing remounts,
// and each keeps its scroll position. Any other conversation (a new thread,
// one not opened since its first message) uses its tabs' elements,
// restarted per switch.
function useKeptChats() {
  const keptIds = useAppStore((s) => s.keptChats);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const chatTabs = useAppStore((s) => s.chatTabs);
  const panelTabs = useAppStore((s) => s.panelTabs);
  const savedChat = useAppStore((s) => s.chatStateByConversation);
  const savedPanel = useAppStore((s) => s.panelStateByConversation);
  const conversations = useConversations();
  const kept = keptIds.flatMap((id): KeptConversation[] => {
    const conversation = conversations.find((c) => c.id === id);
    if (!conversation) return [];
    const isBoard = conversation.role === "project";
    let tabs: TabState = { chatTabs, panelTabs };
    if (id !== activeSessionId) {
      const saved = { panel: savedPanel[id], chat: savedChat[id] };
      const restored = isBoard
        ? withProjectChatTab(saved.panel, saved.chat)
        : saved;
      tabs = {
        chatTabs: restored.chat?.chatTabs ?? [PRIMARY_CHAT_TAB],
        panelTabs: restored.panel?.panelTabs ?? [],
      };
    }
    const areaOf = (kind: KeptPart): TabArea | null =>
      tabs.chatTabs.some((t) => t.kind === kind)
        ? "center"
        : tabs.panelTabs.some((t) => t.kind === kind)
          ? "side"
          : null;
    return [
      {
        id,
        projectRoot: conversation.projectRoot,
        isBoard,
        areas: {
          primary: areaOf("primary") ?? "center",
          projectchat: isBoard ? areaOf("projectchat") : null,
        },
      },
    ];
  });
  const activeKept =
    activeSessionId && kept.some((c) => c.id === activeSessionId)
      ? activeSessionId
      : null;
  return { kept, activeKept };
}

// Whether a tab's own element is set aside for its kept conversation's.
const drawnByKept = (t: WorkspaceTab, activeKept: string | null) =>
  !!activeKept && (t.kind === "primary" || t.kind === "projectchat");

// The parts a kept conversation has: a chat's transcript; a board's board
// and project chat.
function keptParts(c: KeptConversation): KeptPart[] {
  return c.isBoard ? ["primary", "projectchat"] : ["primary"];
}

function KeptPartContent({
  conversation: c,
  part,
}: {
  conversation: KeptConversation;
  part: KeptPart;
}) {
  if (part === "projectchat" && c.projectRoot)
    return (
      <ProjectChat
        sessionId={c.id}
        projectRoot={c.projectRoot}
        compact={c.areas.projectchat === "side"}
      />
    );
  if (c.isBoard)
    return c.projectRoot && <BoardTab projectRoot={c.projectRoot} />;
  return <KeptChat sessionId={c.id} projectRoot={c.projectRoot} />;
}

export function TabContentHost() {
  const chatTabs = useAppStore((s) => s.chatTabs);
  const panelTabs = useAppStore((s) => s.panelTabs);
  const viewEpoch = useAppStore((s) => s.viewEpoch);
  // Same gate as `CenterPanel`'s empty state — nothing to show tabs for.
  const ready = useAppStore((s) => !!s.activeSessionId || s.draft !== null);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  // The run button on a transcript's shell code blocks: a new terminal tab
  // with the command typed at the prompt, waiting for Enter.
  const openInTerminal = useCallback(
    (command: string) => openPanelTab("terminal", { command }),
    [openPanelTab],
  );
  // A transcript's ```html previews: Open in a tab, Save as file.
  const previewActions = useHtmlPreviewActions();

  const { kept, activeKept } = useKeptChats();

  // A kept conversation's primary and project chat tabs are drawn by its
  // kept parts below instead.
  const tabs = ready
    ? [...chatTabs, ...panelTabs].filter(
        (t) => keepsMounted(t) && !drawnByKept(t, activeKept),
      )
    : [];

  // Drop the elements of tabs (and kept chats) that have closed — their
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
            // The primary chat restarts per conversation switch (bumping
            // `viewEpoch`) — not per id, so a new
            // thread getting its id on its first message doesn't remount it.
            // Same for a project's chat tab, whose id every board shares.
            tab.kind === "primary" || tab.kind === "projectchat"
              ? `${tab.id}:${viewEpoch}`
              : tab.id,
          ),
        )}
        {kept.map((c) => (
          <ChatStreamKeeper key={c.id} sessionId={c.id} />
        ))}
        {kept.flatMap((c) =>
          keptParts(c).map((part) =>
            createPortal(
              <Pausable id={keptSlotId(c.id, part)}>
                <KeptPartContent conversation={c} part={part} />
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
   * conversations' parts that sit in it (`useKeptChats`), all hidden but the
   * open conversation's, while the matching tab is active. */
  area: TabArea;
  /** Hide every tab, e.g. while the side panel shows its tab picker. */
  hidden?: boolean;
}) {
  const { kept, activeKept } = useKeptChats();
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
      {/* Id order, not tab order: reordering tabs (or switching chats) then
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
