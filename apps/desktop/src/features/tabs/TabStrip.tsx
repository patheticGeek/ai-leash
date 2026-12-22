import { TopBand } from "@ai-leash/ui/shell";
import { Badge } from "@astryxdesign/core/Badge";
import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { StackItem } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { defineTheme, Theme, useTheme } from "@astryxdesign/core/theme";
import {
  colorVars,
  sizeVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { useDndContext } from "@dnd-kit/core";
import {
  horizontalListSortingStrategy,
  SortableContext,
} from "@dnd-kit/sortable";
import * as stylex from "@stylexjs/stylex";
import {
  AtSign,
  ClipboardList,
  Pencil,
  Play,
  RotateCcw,
  SquareTerminal,
  Terminal,
  X,
} from "lucide-react";
import { type ReactNode, useRef, useState, type WheelEvent } from "react";
import { useBgTerminals } from "@/data/bgTerminals";
import { useSubAgents } from "@/data/subAgents";
import { useMentionThread } from "@/features/thread/hooks/useMentionThread";
import { defaultThemeSlug, themes } from "../../astryx-themes";
import { useGenerating } from "../../lib/generatingQuery";
import { planRequestFor, useAppStore, type WorkspaceTab } from "../../store";
import { isPinnedTab } from "../../store/panelSlice";
import { RunIcon } from "../actions/RunIcon";
import { useActions } from "../actions/useActions";
import { useIsBoardView } from "../board/useIsBoardView";
import { bgTerminalState } from "../side-panel/tabs/bgTerminalState";
import { clipTitle, isClippedTitle, tabIcon } from "./tabKinds";
import { tabThreadId } from "./tabThread";
import { useSortableTab } from "./useTabDnd";
import { useTabTitle } from "./useTabTitle";

// The highlight sits mid-image and the image is 3x the text's width, so at
// both ends of the sweep the text only sees flat dim text — the loop restarts
// seamlessly instead of jumping. No-repeat keeps a second tile from showing
// the highlight again at the end.
const shineSweep = stylex.keyframes({
  from: { backgroundPosition: "100% 0" },
  to: { backgroundPosition: "0% 0" },
});
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";
const DIM = colorVars["--color-text-disabled"];
const BRIGHT = colorVars["--color-text-primary"];

const styles = stylex.create({
  // Lets the strip shrink below its tabs' width and scroll instead.
  strip: { minWidth: 0 },
  // The selected underline sits on the band's bottom edge, not 1px under
  // the tab: the tabs (size sm) are centred in the taller band (`TopBand`),
  // so drop the indicator through the gap below them (the strip already
  // bleeds by that much, so it isn't clipped).
  tabList: {
    minWidth: 0,
    "--_tab-indicator-bottom": `calc(-1 * ((${spacingVars["--spacing-9"]} - ${sizeVars["--size-element-sm"]}) / 2))`,
  },
  dragging: { opacity: 0.4 },
  // The context menu's trigger wrapper takes no box, so the tab stays a
  // direct flex child of the strip.
  menuTrigger: { display: "contents" },
  // A running tab's label until it's opened: a light sweeping across it.
  shining: {
    backgroundImage: `linear-gradient(100deg, ${DIM} 40%, ${BRIGHT} 50%, ${DIM} 60%)`,
    backgroundSize: "300% 100%",
    backgroundRepeat: "no-repeat",
    backgroundPosition: { default: "100% 0", [REDUCED_MOTION]: "50% 0" },
    backgroundClip: "text",
    WebkitBackgroundClip: "text",
    color: "transparent",
    animationName: { default: shineSweep, [REDUCED_MOTION]: "none" },
    animationDuration: "2.2s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
});

// Only the Agent (or Board) tab and a project's thread tab can't be closed;
// the others reopen from the side panel's + picker.
const isClosable = (tab: WorkspaceTab) => !isPinnedTab(tab);

// A strip with no scroll arrows: TabList's overflow keeps its edge fade on
// the side(s) with hidden tabs, and wheel, drag and focus still scroll it.
// The arrows are their own theme part, so a nested Theme over the app's
// (the pattern Tab's docs give for restyling one strip) hides them here and
// nowhere else.
const arrowlessTheme = defineTheme({
  name: "ai-leash-tab-strip-arrowless",
  extends: themes[defaultThemeSlug],
  components: {
    "tab-scroll-button": { base: { display: "none" } },
  },
});

// A mouse wheel only scrolls vertically, which a one-row strip can't; turn
// it sideways onto the strip's scroller (the element that overflows).
function scrollStripSideways(e: WheelEvent<HTMLElement>) {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  let el = e.target as HTMLElement | null;
  while (el && el !== e.currentTarget) {
    if (el.scrollWidth > el.clientWidth) {
      el.scrollLeft += e.deltaY;
      return;
    }
    el = el.parentElement;
  }
}

// An Action output tab's icon carries its run state, from the same list the
// Actions tab and the top bar's split button read: amber Stop while running,
// red Play after a non-zero exit, plain Play otherwise (`RunIcon`). An id
// that's no longer defined keeps the kind's plain icon.
function ActionTabIcon({ actionId }: { actionId: string }) {
  const { actions } = useActions();
  const action = actions.find((a) => a.id === actionId);
  if (!action) return <Icon icon={Play} size="sm" color="secondary" />;
  // Status, not a control: Play in the run's colour, never Stop.
  return <RunIcon action={action} neutralColor="secondary" isStatusOnly />;
}

// A terminal tab's icon: amber while a program runs in it, plain at an idle
// prompt — the same tones as an Action's output tab (`RunIcon`).
function TerminalTabIcon({ tabId }: { tabId: string }) {
  const running = useAppStore((s) => !!s.terminalRunning[tabId]);
  return (
    <Icon
      icon={SquareTerminal}
      size="sm"
      color={running ? "warning" : "secondary"}
    />
  );
}

// A background terminal's output tab: its kind's icon in the terminal's
// status colour (`bgTerminalState`), never a control.
function BgTerminalTabIcon({ terminalId }: { terminalId: string }) {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const terminal = useBgTerminals(activeThreadId).find(
    (t) => t.id === terminalId,
  );
  const tone = terminal ? bgTerminalState(terminal).tone : "neutral";
  return (
    <Icon
      icon={Terminal}
      size="sm"
      color={tone === "neutral" ? "secondary" : tone}
    />
  );
}

// The Plan tab's icon: amber while the plan waits on your approval, the
// colour the nav panel row and the transcript's Plan row use for it.
function PlanTabIcon() {
  const waiting = useAppStore(
    (s) => planRequestFor(s, s.activeThreadId) !== null,
  );
  return (
    <Icon
      icon={ClipboardList}
      size="sm"
      color={waiting ? "warning" : "secondary"}
    />
  );
}

// One tab of the strip: its kind's icon, then its title, then any status.
// A Tab is a <button>, so a close IconButton can't go inside it (a button in
// a button is invalid) and one beside it breaks the hover pill and the
// selected underline. So, like a browser tab, the close control lives in
// the Tab's own icon slot: while the pointer is over the tab or it has
// keyboard focus, the kind icon gives way to an × in the same box, so
// nothing shifts. The × is a button-role element with its own name and
// tooltip; it takes no tab stop (TabList's roving stop stays the one),
// since Ctrl+W on the focused tab is the keyboard path, announced through
// aria-keyshortcuts. Pressing it doesn't start a drag; middle-click anywhere
// on the tab closes it too. The Agent tab has no onClose, so it keeps its
// icon.
function StripTab({
  tab,
  isBoard,
  isShining,
  isSelected,
  status,
  onClose,
}: {
  tab: WorkspaceTab;
  /** A project's board view, whose primary tab is its Board. */
  isBoard: boolean;
  isShining: boolean;
  isSelected: boolean;
  /** Passive status after the title: a running count or an unsaved marker. */
  status?: ReactNode;
  onClose?: () => void;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const closeRef = useRef<HTMLElement>(null);
  const tabRef = useRef<HTMLElement | null>(null);
  const { isDragging, ref: sortableRef, ...sortable } = useSortableTab(tab.id);
  const setRenamingTabId = useAppStore((s) => s.setRenamingTabId);
  const renameTab = useAppStore((s) => s.renameTab);
  // A thread tab's thread, for its "Mention in thread".
  const threadId = useAppStore((s) =>
    tabThreadId(tab, s.activeThreadId, isBoard),
  );
  const mentionThread = useMentionThread();
  const title = useTabTitle(tab, isBoard);
  // A side thread's own turn (its thread isn't the strip's).
  const sideRunning = useGenerating(
    tab.kind === "sidethread" ? (tab.sideThreadId ?? "") : "",
  ).active;
  const shining = isShining || (sideRunning && !isSelected);
  const closeLabel = `Close ${title}`;
  const isTerminal = tab.kind === "terminal";
  const icon =
    onClose && (isHovered || isFocused) ? (
      <>
        <HStack
          as="span"
          ref={closeRef}
          role="button"
          tabIndex={-1}
          aria-label={closeLabel}
          align="center"
          // No drag, no press feedback, no focus move off the tab.
          onPointerDown={(e: React.PointerEvent) => {
            if (e.button === 0) e.stopPropagation();
          }}
          onMouseDown={(e: React.MouseEvent) => {
            if (e.button === 0) e.preventDefault();
          }}
          onClick={(e: React.MouseEvent) => {
            e.stopPropagation();
            onClose();
          }}
          onKeyDown={(e: React.KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        >
          <Icon icon={X} size="sm" color="secondary" />
        </HStack>
        <Tooltip anchorRef={closeRef} content={closeLabel} />
      </>
    ) : tab.kind === "action" && tab.path ? (
      <ActionTabIcon actionId={tab.path} />
    ) : tab.kind === "bgterminal" && tab.path ? (
      <BgTerminalTabIcon terminalId={tab.path} />
    ) : isTerminal ? (
      <TerminalTabIcon tabId={tab.id} />
    ) : tab.kind === "plan" ? (
      <PlanTabIcon />
    ) : (
      <Icon icon={tabIcon(tab, isBoard)} size="sm" color="secondary" />
    );
  const strip = (
    <Tab
      {...sortable}
      ref={(el: HTMLElement | null) => {
        sortableRef(el);
        tabRef.current = el;
      }}
      value={tab.id}
      label={clipTitle(title)}
      icon={icon}
      xstyle={[shining && styles.shining, isDragging && styles.dragging]}
      endContent={status}
      {...(isTerminal && {
        onDoubleClick: () => setRenamingTabId(tab.id),
      })}
      {...(onClose && {
        "aria-keyshortcuts": "Control+W",
        onPointerEnter: () => setIsHovered(true),
        onPointerLeave: () => setIsHovered(false),
        // Keyboard focus only: a click also focuses the tab, and that
        // shouldn't leave its × showing once the pointer moves off.
        onFocus: (e: React.FocusEvent<HTMLButtonElement>) =>
          setIsFocused(e.currentTarget.matches(":focus-visible")),
        onBlur: () => setIsFocused(false),
        // No autoscroll cursor on a middle press; the release closes.
        onMouseDown: (e: React.MouseEvent<HTMLButtonElement>) => {
          if (e.button === 1) e.preventDefault();
        },
        onAuxClick: (e: React.MouseEvent<HTMLButtonElement>) => {
          if (e.button === 1) {
            e.preventDefault();
            onClose();
          }
        },
        onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w") {
            e.preventDefault();
            onClose();
          }
        },
      })}
    />
  );
  // A clipped title shows in full on hover.
  const withTooltip = isClippedTitle(title) ? (
    <>
      {strip}
      <Tooltip anchorRef={tabRef} content={title} placement="below" />
    </>
  ) : (
    strip
  );
  // A thread tab's menu has "Mention in thread" (its `@thread:` token into the
  // message box used last, `useMentionThread`), the menu path beside
  // dragging it onto a composer.
  if (threadId) {
    return (
      <ContextMenu
        label={`${title} actions`}
        menuWidth="auto"
        triggerAs="span"
        triggerXstyle={styles.menuTrigger}
        items={[
          {
            label: "Mention in thread",
            icon: <AtSign size={14} />,
            onClick: () => mentionThread(threadId),
          },
        ]}
      >
        {withTooltip}
      </ContextMenu>
    );
  }
  if (!isTerminal) return withTooltip;
  return (
    <ContextMenu
      label={`${title} actions`}
      menuWidth="auto"
      triggerAs="span"
      triggerXstyle={styles.menuTrigger}
      items={[
        {
          label: "Rename terminal…",
          icon: <Pencil size={14} />,
          onClick: () => setRenamingTabId(tab.id),
        },
        ...(tab.userTitle
          ? [
              {
                label: "Use automatic title",
                icon: <RotateCcw size={14} />,
                onClick: () => renameTab(tab.id, null),
              },
            ]
          : []),
        ...(onClose
          ? [
              {
                label: "Close terminal",
                icon: <X size={14} />,
                onClick: onClose,
              },
            ]
          : []),
      ]}
    >
      {withTooltip}
    </ContextMenu>
  );
}

// The tab row of either area: an underline `TabList` at size sm inside the
// pane's top band (`TopBand`), the same in both panes so the two bands read
// as one bar. Every tab kind can sit in either one, so each tab's
// decorations (icon, running shine, sub-agent count, unsaved marker) follow
// its kind, not the strip it's in. Tabs drag to reorder and between areas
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
  const { mode } = useTheme();
  const { active } = useDndContext();
  const closeTab = useAppStore((s) => s.closeTab);
  const openFiles = useAppStore((s) => s.openFiles);
  // Scoped to the active thread — otherwise this would count another
  // thread's still-running sub-agents too, once more than one has
  // ever been loaded into memory this session.
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  // Backend-driven per-thread activity — the primary tab is covered by the
  // always-mounted `useGeneratingListener` (`App.tsx`), `useSubAgents`
  // covers sub-agent tabs (no `generating` event of its own; `status` is
  // already tracked for the Sub-agents tab).
  const primaryGenerating = useGenerating(activeThreadId ?? "").active;
  // In a project's board view the primary tab is the Board, and the thread
  // that runs is its project thread tab.
  const isBoard = useIsBoardView();

  const subAgentTasks = useSubAgents(activeThreadId);
  const runningSubAgents = subAgentTasks.filter(
    (t) => t.status === "running",
  ).length;

  const strip = (
    <TabList
      aria-label={label}
      value={value}
      onChange={onSelect}
      size="sm"
      xstyle={styles.tabList}
    >
      <SortableContext
        items={tabs.map((t) => t.id)}
        strategy={horizontalListSortingStrategy}
      >
        {tabs.map((tab) => {
          const running =
            tab.kind === (isBoard ? "projectthread" : "primary")
              ? primaryGenerating
              : tab.kind === "subagent" &&
                subAgentTasks.find((t) => t.subThreadId === tab.subThreadId)
                  ?.status === "running";
          const dirty =
            tab.kind === "file" &&
            !!openFiles.find((f) => f.path === tab.path)?.dirty;
          return (
            <StripTab
              key={tab.id}
              tab={tab}
              isBoard={isBoard}
              // Only shine while this tab isn't the one you're already
              // looking at — the active tab's own content already shows its
              // running state (the "Working for…"/"Waiting" indicator).
              isShining={!!running && tab.id !== value}
              isSelected={tab.id === value}
              status={
                tab.kind === "subagents" && runningSubAgents > 0 ? (
                  <Badge variant="info" label={runningSubAgents} />
                ) : dirty ? (
                  <StatusDot variant="neutral" label="Unsaved changes" />
                ) : undefined
              }
              onClose={isClosable(tab) ? () => closeTab(tab.id) : undefined}
            />
          );
        })}
      </SortableContext>
    </TabList>
  );

  const showScrollArrows = hasScrollArrows && !active;

  return (
    <TopBand
      start={
        <>
          {startContent}
          <StackItem
            size="fill"
            xstyle={styles.strip}
            onWheel={scrollStripSideways}
          >
            {showScrollArrows ? (
              strip
            ) : (
              <Theme theme={arrowlessTheme} mode={mode}>
                {strip}
              </Theme>
            )}
          </StackItem>
        </>
      }
      end={endContent}
    />
  );
}
