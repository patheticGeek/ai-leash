import type { ActionSummary, BgTerminalSummary } from "@ai-leash/core/types";
import { bgTerminalState, runState } from "@ai-leash/core/workspace";
import {
  type DrawTab,
  type StripTab,
  type TabIconTone,
  TabStrip as TabStripView,
} from "@ai-leash/ui/panels";
import type { RowAction } from "@ai-leash/ui/primitives";
import { TopBand } from "@ai-leash/ui/shell";
import { useDndContext } from "@dnd-kit/core";
import {
  horizontalListSortingStrategy,
  SortableContext,
} from "@dnd-kit/sortable";
import { AtSign, Pencil, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useBgTerminals } from "@/data/bgTerminals";
import { useThreadAttention } from "@/data/threadAttention";
import { useMentionThread } from "@/features/thread/hooks/useMentionThread";
import { useGenerating } from "../../lib/generatingQuery";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import {
  planRequestFor,
  tabTitle,
  useAppStore,
  type WorkspaceTab,
} from "../../store";
import { isPinnedTab } from "../../store/panelSlice";
import { useActions } from "../actions/useActions";
import { useIsBoardView } from "../board/useIsBoardView";
import { useShownSubAgents } from "../thread/hooks/useShownSubAgents";
import { tabFilePath } from "./tabFilePath";
import { tabIcon } from "./tabKinds";
import { tabAttentionThreadId, tabThreadId } from "./tabThread";
import { useSortableTab } from "./useTabDnd";
import { useTabTitle } from "./useTabTitle";

// An Action output tab's icon carries its run state, from the same list the
// Actions tab and the top bar's split button read: amber while running, red
// after a non-zero exit (always Play: a status, not a control). An id that's
// no longer defined keeps the plain icon.
function actionTone(actions: ActionSummary[], id: string): TabIconTone {
  const action = actions.find((a) => a.id === id);
  const tone = action ? runState(action).tone : "neutral";
  return tone === "neutral" ? "secondary" : tone;
}

// A background terminal's output tab, in the terminal's status colour.
function bgTerminalTone(
  terminals: readonly BgTerminalSummary[],
  id: string,
): TabIconTone {
  const terminal = terminals.find((t) => t.id === id);
  const tone = terminal ? bgTerminalState(terminal).tone : "neutral";
  return tone === "neutral" ? "secondary" : tone;
}

// One tab: makes it draggable, and adds what it takes a hook per tab to know
// (a side thread's title, its running turn, the program in its terminal,
// whether its thread waits for the user) and its menu.
function SortableTab({
  tab,
  isBoard,
  isShining,
  isSelected,
  draw,
}: {
  tab: WorkspaceTab;
  isBoard: boolean;
  isShining: boolean;
  isSelected: boolean;
  draw: DrawTab;
}) {
  const drag = useSortableTab(tab.id);
  const setRenamingTabId = useAppStore((s) => s.setRenamingTabId);
  const renameTab = useAppStore((s) => s.renameTab);
  // A thread tab's thread, for its "Mention in thread".
  const threadId = useAppStore((s) =>
    tabThreadId(tab, s.activeThreadId, isBoard),
  );
  const mentionThread = useMentionThread();
  const title = useTabTitle(tab, isBoard);
  // Amber while a program runs in a terminal tab, and while a plan waits on
  // your approval — the same tone as an Action's output tab, and as the
  // nav panel row and the transcript's Plan row.
  const isProgramRunning = useAppStore(
    (s) => tab.kind === "terminal" && !!s.terminalRunning[tab.id],
  );
  const isPlanWaiting = useAppStore(
    (s) => tab.kind === "plan" && planRequestFor(s, s.activeThreadId) !== null,
  );
  // A side thread's own turn (its thread isn't the strip's).
  const isSideRunning = useGenerating(
    tab.kind === "sidethread" ? (tab.sideThreadId ?? "") : "",
  ).active;

  // The selected tab's own content already shows the prompt. With the tab
  // chooser over the content, the strip has no selected tab.
  const waitingFor = useThreadAttention(
    useAppStore((s) => tabAttentionThreadId(tab, s.activeThreadId, isBoard)),
  );
  const attention = isSelected ? null : waitingFor;

  const actions: RowAction[] = [];
  if (threadId) {
    // Its `@thread:` token into the message box used last (`useMentionThread`),
    // the menu path beside dragging it onto a composer.
    actions.push({
      id: "mention",
      label: "Mention in thread",
      icon: AtSign,
      onSelect: () => mentionThread(threadId),
    });
  }
  const isTerminal = tab.kind === "terminal";
  if (isTerminal) {
    actions.push({
      id: "rename",
      label: "Rename terminal…",
      icon: Pencil,
      onSelect: () => setRenamingTabId(tab.id),
    });
    if (tab.userTitle) {
      actions.push({
        id: "automatic",
        label: "Use automatic title",
        icon: RotateCcw,
        onSelect: () => renameTab(tab.id, null),
      });
    }
  }

  return draw(drag, {
    title,
    actions,
    attention,
    isShining: isShining || (isSideRunning && !isSelected),
    ...((isProgramRunning || isPlanWaiting) && { iconTone: "warning" }),
    ...(isTerminal && { onDoubleClick: () => setRenamingTabId(tab.id) }),
  });
}

// The tab row of either area: `TabStrip` from @ai-leash/ui inside the pane's
// top band (`TopBand`), the same in both panes so the two bands read as one
// bar. Every tab kind can sit in either one, so each tab's decorations
// (icon, running shine, sub-agent count, unsaved marker) follow its kind,
// not the strip it's in. Tabs drag to reorder and between areas
// (`TabDnd.tsx`). `startContent` leads the tabs (the nav panel's expand
// toggle); `endContent` follows them at the band's end (the centre's
// actions and panel toggle, the side panel's + and the window controls).
export default function TabStrip({
  tabs,
  value,
  onSelect,
  label,
  startContent,
  endContent,
  hasScrollArrows = true,
}: {
  tabs: WorkspaceTab[];
  /** The selected tab id ("" for none). */
  value: string;
  onSelect: (id: string) => void;
  /** Names the strip for assistive technology. */
  label: string;
  /** Before the tabs, on the same line. */
  startContent?: ReactNode;
  /** At the band's end, after the tabs. */
  endContent?: ReactNode;
  /** false: overflowing tabs show only the edge fade, no arrow buttons. */
  hasScrollArrows?: boolean;
}) {
  const { active } = useDndContext();
  const closeTab = useAppStore((s) => s.closeTab);
  const openFiles = useAppStore((s) => s.openFiles);
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  // Backend-driven per-thread activity — the primary tab is covered by the
  // always-mounted `useGeneratingListener` (`App.tsx`), `useShownSubAgents`
  // covers sub-agent tabs (no `generating` event of its own; `status` is
  // already tracked for the Sub-agents tab).
  const primaryGenerating = useGenerating(activeThreadId ?? "").active;
  // In a project's board view the primary tab is the Board, and the thread
  // that runs is its project thread tab.
  const isBoard = useIsBoardView();
  const checkoutPath = useActiveCheckoutPath();
  const { actions } = useActions();
  const bgTerminals = useBgTerminals(activeThreadId);
  const { jobs: subAgentTasks } = useShownSubAgents();
  const runningSubAgents = subAgentTasks.filter(
    (t) => t.status === "running",
  ).length;

  function isRunning(tab: WorkspaceTab): boolean {
    if (tab.kind === (isBoard ? "projectthread" : "primary")) {
      return primaryGenerating;
    }
    return (
      tab.kind === "subagent" &&
      subAgentTasks.find((t) => t.subThreadId === tab.subThreadId)?.status ===
        "running"
    );
  }

  const stripTabs: StripTab[] = tabs.map((tab) => ({
    id: tab.id,
    title: tabTitle(tab, isBoard),
    tooltip: tab.url || tabFilePath(tab, checkoutPath),
    icon: tabIcon(tab, isBoard),
    iconTone:
      tab.kind === "action" && tab.path
        ? actionTone(actions, tab.path)
        : tab.kind === "bgterminal" && tab.path
          ? bgTerminalTone(bgTerminals, tab.path)
          : "secondary",
    // Only shine while this tab isn't the one you're already looking at —
    // the active tab's own content already shows its running state (the
    // "Working for…"/"Waiting" indicator).
    isShining: isRunning(tab) && tab.id !== value,
    count: tab.kind === "subagents" ? runningSubAgents : undefined,
    hasUnsavedChanges:
      tab.kind === "file" &&
      !!openFiles.find((f) => f.path === tab.path)?.dirty,
    // Only the Agent (or Board) tab and a project's thread tab can't be
    // closed; the others reopen from the side panel's + picker.
    isClosable: !isPinnedTab(tab),
  }));

  return (
    <TopBand
      start={
        <>
          {startContent}
          <SortableContext
            items={tabs.map((t) => t.id)}
            strategy={horizontalListSortingStrategy}
          >
            <TabStripView
              tabs={stripTabs}
              value={value}
              onSelect={onSelect}
              onClose={closeTab}
              label={label}
              hasScrollArrows={hasScrollArrows && !active}
              renderTab={(stripTab, draw) => {
                const tab = tabs.find((t) => t.id === stripTab.id);
                return (
                  tab && (
                    <SortableTab
                      key={tab.id}
                      tab={tab}
                      isBoard={isBoard}
                      isShining={!!stripTab.isShining}
                      isSelected={tab.id === value}
                      draw={draw}
                    />
                  )
                );
              }}
            />
          </SortableContext>
        </>
      }
      end={endContent}
    />
  );
}
