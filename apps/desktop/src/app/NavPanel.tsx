import {
  formatDateTime,
  formatDuration,
  formatRelativeAge,
} from "@ai-leash/core/text";
import { ownerSpendLines } from "@ai-leash/core/transcript";
import type {
  ElicitationRequestPayload,
  PermissionRequestPayload,
  Preferences,
  UpdateInfo,
} from "@ai-leash/core/types";
import { Avatar } from "@astryxdesign/core/Avatar";
import { Button } from "@astryxdesign/core/Button";
import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { Divider } from "@astryxdesign/core/Divider";
import {
  DropdownMenu,
  DropdownMenuGroup,
  type DropdownMenuOption,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { Kbd } from "@astryxdesign/core/Kbd";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import type { ResizableRegion } from "@astryxdesign/core/Resizable";
import {
  SideNav,
  SideNavCollapseButton,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
} from "@astryxdesign/core/SideNav";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, Stack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  borderVars,
  colorVars,
  sizeVars,
  spacingVars,
  textSizeVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Archive,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Download,
  Folder,
  FolderMinus,
  FolderPlus,
  LayoutDashboard,
  ListFilter,
  MessagesSquare,
  QuestionMark,
  Search,
  SettingsIcon,
  ShieldAlert,
  SquarePen,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useOwnerUsage } from "@/data/usage";
import UsageNavPanelCards from "@/features/usage/UsageNavPanelCards";
import { STATUS_LABELS, useBoard, useBoardSummaries } from "../data/board";
import { usePreference, useSetPreferences } from "../data/preferences";
import { useProjectIcon, useProjectLastOpened } from "../data/projects";
import { useRunningUnder } from "../data/runningUnder";
import {
  needsHistoryPrefetch,
  PRESS_REUSE_MS,
  prefetchThreadHistory,
} from "../data/threadHistory";
import {
  threadLabel,
  threadTitle,
  useThreadSummary,
  useThreads,
} from "../data/threads";
import { PriorityBadge } from "../features/board/TaskMeta";
import { STATUS_DOT } from "../features/board/taskColors";
import { useFinishTask } from "../features/board/useFinishTask";
import {
  type ExportDemoScenario,
  useExportDemoScenario,
} from "../features/debug/useExportDemoScenario";
import { useMentionThread } from "../features/thread/hooks/useMentionThread";
import { useMinuteClock, useSecondClock } from "../hooks/useMinuteClock";
import { BUILD_LABEL } from "../lib/buildChannel";
import { useGenerating } from "../lib/generatingQuery";
import { splitNavPanelProjects } from "../lib/navPanelProjects";
import { kbdKeys, SHORTCUTS, withShortcut } from "../lib/shortcuts";
import { api } from "../lib/tauriApi";
import { threadDragSource } from "../lib/threadDrop";
import { useCurrentGitBranch } from "../lib/useCurrentGitBranch";
import {
  elicitationForThread,
  permissionForThread,
  type RecentProject,
  type ThreadSummary,
  useAppStore,
} from "../store";
import DeleteThreadDialog from "./DeleteThreadDialog";
import type { NavPanelCollapse } from "./navPanelCollapse";
import { pickAndAddProject, startNewThread } from "./projectActions";
import RemoveProjectDialog from "./RemoveProjectDialog";

// The nav panel's extra text tones. The theme has only primary, secondary and
// disabled text colours: primary (near-white) glares on a thread title at
// rest, and there's no tone behind secondary for metadata. Both are mixed
// from primary and disabled, never from secondary, since the rows below
// re-point `--color-text-secondary` at them (see `threadTitle`).
// A thread title at rest: clearly above secondary, short of primary, which
// stays for the hovered and selected row.
const TITLE_TEXT = `color-mix(in oklab, ${colorVars["--color-text-primary"]} 78%, ${colorVars["--color-text-disabled"]})`;
// Metadata and done threads: behind secondary, still readable.
const MUTED_TEXT = `color-mix(in oklab, ${colorVars["--color-text-primary"]} 32%, ${colorVars["--color-text-disabled"]})`;

const styles = stylex.create({
  // The Search button's icon and text at its start and its Ctrl+K badge at
  // its end, like the rows' badges below it. Button wraps its content in a
  // span that hugs the text, so the row can't grow to the edge from inside
  // it; instead the button is a size container and the row takes its full
  // content width (`100cqw`).
  // The collapse chevron's glyph on the content edge the rows' badges end
  // at: the heading already pads its end like the rows do, and the button's
  // own box centres a 1rem glyph in `--size-element-sm`, which put the
  // chevron that much further in. Pull the box out by that inset.
  collapseButton: {
    marginInlineEnd: `calc((${sizeVars["--size-element-sm"]} - 1rem) / -2)`,
  },
  // The rows' inline padding (navItemStyles' `--spacing-2`, not Button's
  // `--spacing-3`), so its icon, text and badge line up with New thread's.
  searchButton: {
    containerType: "inline-size",
    paddingInline: spacingVars["--spacing-2"],
  },
  searchContent: { width: "100cqw" },
  // The top line's buttons are ghost with a hairline outline: findable as
  // buttons without a frosted fill pulling the eye. Astryx has no outline
  // variant; an inset shadow draws the border without changing their size.
  outlined: {
    boxShadow: `inset 0 0 0 ${borderVars["--border-width"]} ${colorVars["--color-border"]}`,
  },
  // Update available: green text at rest and on hover. The theme colours
  // the row's inner button `--color-text-secondary`, and primary on hover,
  // so re-point both on the wrapper.
  updateRow: {
    "--color-text-secondary": colorVars["--color-text-green"],
    "--color-text-primary": colorVars["--color-text-green"],
  },
  // "No projects / threads yet", inset like the rows' text.
  emptyNote: {
    paddingInline: spacingVars["--spacing-2"],
    paddingBlock: spacingVars["--spacing-2"],
  },
  // The hairline between the nav panel and the rest of the window, full
  // height. AppShell draws one only in its `section` variant, which would
  // also drop the elevated variant's colours (#42), and the theme has no
  // side-nav border to set, so it's drawn here.
  rail: {},
  // A collapsible SideNavItem lays its children out in a grid that takes the
  // rows' min-content width, so long titles push the end slots out of the
  // rail. Containing the inline size keeps the rows inside it.
  nested: { contain: "inline-size" },
  // The filter button stays lit while a task-thread filter is on.
  filterOn: { color: colorVars["--color-text-accent"] },
  // The nav panel's text hierarchy: an open thread's or task's title
  // (`TITLE_TEXT`) is a step brighter than everything around it (project
  // names, Board, the menu rows, section titles: the theme's secondary
  // side-nav-item tone); metadata and done threads sit behind (`MUTED_TEXT`).
  // The theme can't do this: it has one `side-nav-item` part for every row
  // and can't target nested rows. And `xstyle` lands on SideNavItem's outer
  // wrapper while the theme colours the row's button inside it, so a `color`
  // here never reaches the text. Instead these re-point the token the theme
  // reads for the at-rest colour, which the button inherits
  // (`titleTone`); hovered and selected rows still turn primary through the
  // theme.
  threadTitle: { "--color-text-secondary": TITLE_TEXT },
  doneTitle: { "--color-text-secondary": MUTED_TEXT },
  // Metadata — reply ages, counts, the flat rows' project · branch line.
  muted: { color: MUTED_TEXT },
  // A flat-layout thread row's label (an `Item`, not a `SideNavItem`): the
  // interface size (14px, like the rows), the grouped rows' title tone,
  // primary when hovered or selected.
  rowLabel: {
    fontSize: textSizeVars["--font-size-base"],
    color: {
      default: TITLE_TEXT,
      [stylex.when.ancestor(":hover")]: colorVars["--color-text-primary"],
    },
  },
  rowLabelOn: { color: colorVars["--color-text-primary"] },
  // Takes the line's spare width, so the status after it sits at the row's
  // right edge however short the title is.
  flatTitle: { minWidth: 0, flexShrink: 1, flexGrow: 1 },
  // Holds the title line's room for the ⋯ while it shows. The ⋯ itself can't
  // sit in the title line (that's inside the row's button), so it's laid over
  // the row's end from outside the Item (`flatActions`), out of the flow, and
  // the second line keeps the row's full width. The slot is the whole ⋯
  // button, so its hit area never covers the status before it.
  flatActionsSlot: { width: sizeVars["--size-element-sm"], flexShrink: 0 },
  flatActions: {
    position: "absolute",
    insetInlineEnd: `calc(${spacingVars["--spacing-1"]} + ${spacingVars["--spacing-0-5"]})`,
    // On the title line's centre: `RevealedActions` has no height of its
    // own and centres the ⋯ on itself.
    insetBlockStart: `calc(${spacingVars["--spacing-1"]} + 1lh / 2)`,
  },
  // Second line: the project truncates first; the branch keeps its place on
  // the right (capped so a very long one can't push the project out).
  projectName: { minWidth: 0, flexShrink: 1 },
  branchName: { flexShrink: 0, maxWidth: "60%" },
  // The open Done list lives in the side nav's footer, which doesn't scroll
  // or shrink, so it scrolls on its own past a third of the window rather
  // than squeezing the projects out ("Show all" can be long).
  doneList: { maxHeight: "33vh", overflowY: "auto" },
  // The side nav's scroll area is one column the height of the area, so
  // the section titles stay put and only the lists under them scroll
  // (`fillSection`, `ScrollList`). On the icon rail the area scrolls as a
  // whole, as before, and its items stay centred.
  navFill: { height: "100%", minHeight: 0 },
  navRail: { alignSelf: "stretch", alignItems: "center" },
  // A Projects/Threads section: its title in a fixed row, its list in a row
  // that takes what's left and may shrink to nothing (a grid row's `0`
  // minimum, where a flex item would keep its content's height).
  fillSection: {
    display: "grid",
    gridTemplateRows: "auto minmax(0, 1fr)",
    gridTemplateColumns: "minmax(0, 1fr)",
    minHeight: 0,
    flexShrink: 1,
  },
  // The flat layout's Projects section, beside a long Threads list: its list
  // row keeps room for up to three project rows (a side-nav row is
  // `--size-element-md`, the list's gap `--spacing-0-5`) and scrolls inside
  // it, and the section won't shrink below that (`min-content` is the grid's
  // track minimums), so the threads give way instead. One style per row count
  // so a project or two takes only its own height.
  projectsMin1: {
    gridTemplateRows: `auto minmax(${sizeVars["--size-element-md"]}, 1fr)`,
    minHeight: "min-content",
  },
  projectsMin2: {
    gridTemplateRows: `auto minmax(calc(2 * ${sizeVars["--size-element-md"]} + ${spacingVars["--spacing-0-5"]}), 1fr)`,
    minHeight: "min-content",
  },
  projectsMin3: {
    gridTemplateRows: `auto minmax(calc(3 * ${sizeVars["--size-element-md"]} + 2 * ${spacingVars["--spacing-0-5"]}), 1fr)`,
    minHeight: "min-content",
  },
  // The grouped layout's Threads section (threads with no project), above the
  // projects: at most a third of the window, scrolling past that, so the
  // projects keep their room.
  threadsMax: { maxHeight: "33vh", flexShrink: 0 },
  scrollFrame: { position: "relative", minHeight: 0, flexShrink: 1 },
  // Out into the side nav's inline padding, so focus rings at the rows'
  // edges aren't clipped by the scroll box.
  scrollViewport: {
    minHeight: 0,
    flexShrink: 1,
    overflowY: "auto",
    overflowX: "hidden",
    marginInline: `calc(-1 * ${spacingVars["--spacing-2"]})`,
    paddingInline: spacingVars["--spacing-2"],
  },
  // A fade at a list's top or bottom edge while there's more scrolled out
  // of view that way, like the thread transcript's top fade: the side nav's
  // background (AppShell's nav wash) to transparent.
  scrollFade: {
    position: "absolute",
    insetInline: `calc(-1 * ${spacingVars["--spacing-2"]})`,
    height: spacingVars["--spacing-6"],
    zIndex: 1,
    pointerEvents: "none",
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: "150ms",
  },
  scrollFadeTop: {
    insetBlockStart: 0,
    backgroundImage: `linear-gradient(to bottom, ${colorVars["--color-background-body"]}, transparent)`,
  },
  scrollFadeBottom: {
    insetBlockEnd: 0,
    backgroundImage: `linear-gradient(to top, ${colorVars["--color-background-body"]}, transparent)`,
  },
  scrollFadeShown: { opacity: 1 },
  // "More projects" / "Show all" / "Show less": the muted third tone,
  // primary on hover, one type-scale step (12px) below the rows so they
  // don't read as another project or thread. The theme can't single out
  // buttons in the side nav (`editor how "muted ghost buttons in the side
  // nav"`), so they set it here.
  showMore: {
    alignSelf: "flex-start",
    color: {
      default: MUTED_TEXT,
      ":hover": colorVars["--color-text-primary"],
    },
    fontSize: textSizeVars["--font-size-sm"],
  },
  // The ⋯ never takes its full width from the title: it's out of the flow,
  // anchored at the slot's end edge (which also keeps it inside the rail
  // instead of overflowing past it and scrolling the nav panel sideways), and
  // centred on the slot. At rest the slot is empty; revealed it's the
  // button's full width, so the title gives up that width. The slot
  // takes no negative margin: the dots sit as far from the timer as from the
  // row's edge. The
  // flat row's title line reserves the same (`flatActionsSlot`), so both
  // layouts cut it alike.
  revealAnchor: {
    position: "relative",
    alignItems: "center",
  },
  revealAnchorOpen: {
    width: sizeVars["--size-element-sm"],
    marginInlineStart: `calc(-1 * ${spacingVars["--spacing-1"]})`,
    marginInlineEnd: `calc(-1 * ${spacingVars["--spacing-1"]})`,
  },
  // The row wrapper: anchors a flat row's ⋯ and marks hover for the flat
  // row's label colour (the ⋯ is outside the Item, so the Item can't).
  revealRow: { position: "relative" },
  revealEnd: { position: "absolute", insetInlineEnd: 0 },
  // A row's status at its end: the working timer or the last reply's age.
  // Never shrinks, so it stays on one line and only the title gives way. One
  // type-scale step (12px) below the title, set here rather than left to
  // `--text-supporting-size` so it holds outside a side-nav-section too.
  rowStatus: {
    flexShrink: 0,
    fontSize: textSizeVars["--font-size-sm"],
  },
  // The working timer, in the theme's blue (its accent is neutral, so
  // `color="accent"` would be white).
  working: { color: colorVars["--color-text-blue"] },
  attention: { flexShrink: 0, display: "inline-flex" },
  // The row's hover card: wide enough for a long title or path to wrap
  // over a few lines rather than one per word.
  hoverCard: { maxWidth: "44ch" },
  hoverCardText: { overflowWrap: "anywhere" },
  // A nested side-nav row is indented one `--spacing-6` step, the width of
  // the parent's icon plus the row's gap (16px + `--spacing-2`); pulling the
  // icon back by that puts it in the indent, under the folder icon, and
  // leaves the title where it was.
  attentionInIndent: {
    marginInlineStart: `calc(-1 * ${spacingVars["--spacing-6"]})`,
  },
});

// `xstyle`'s type lists CSS properties only, not custom properties, though
// StyleX compiles them and Astryx passes `xstyle` straight to
// `stylex.props`; hence the one cast.
function titleTone(isDone: boolean): StyleXStyles {
  return (isDone ? styles.doneTitle : styles.threadTitle) as StyleXStyles;
}

// A row's ⋯ slot: empty at rest (so the title keeps the full row), about the
// dots' width while revealed — see `revealAnchor`. The ⋯ is mounted only
// while revealed, with no fade: on WebKitGTK an opacity transition promotes
// it to its own layer, which pushes the rows painted after it into a fresh,
// not-yet-drawn layer, so they blanked for a frame on every hover.
function RevealedActions({
  isRevealed,
  children,
}: {
  isRevealed: boolean;
  children: ReactNode;
}) {
  return (
    <HStack
      as="span"
      xstyle={[styles.revealAnchor, isRevealed && styles.revealAnchorOpen]}
    >
      {isRevealed && (
        <HStack as="span" xstyle={styles.revealEnd}>
          {children}
        </HStack>
      )}
    </HStack>
  );
}

// How long the row's turn has been running, in blue at the row's end (the
// row's only working indicator). Only `RunningTime` ticks (on the clock all
// running rows share), so only that label re-renders each second, and it
// reads the same cross-remount `startedAtMs` the thread's "Working for" footer
// does, so the two agree.
function ElapsedTime({ threadId }: { threadId: string }) {
  const { active, startedAtMs } = useGenerating(threadId);
  if (!active || startedAtMs == null) return null;
  return <RunningTime startedAtMs={startedAtMs} />;
}

function RunningTime({ startedAtMs }: { startedAtMs: number }) {
  const now = useSecondClock();
  return (
    <Text
      type="supporting"
      textWrap="nowrap"
      hasTabularNumbers
      xstyle={[styles.rowStatus, styles.working]}
    >
      {formatDuration(Math.max(0, now - startedAtMs) / 1000)}
    </Text>
  );
}

// How long ago the agent last replied ("5m", "2h", "3d"), where an idle row
// would show the working timer: the timer's size, in the muted secondary
// tone. Every row reads the one shared minute clock (`useMinuteClock`), so
// the labels tick together without a timer each.
function ReplyAge({ lastReplyAt }: { lastReplyAt: number }) {
  const now = useMinuteClock();
  return (
    <Text
      type="supporting"
      textWrap="nowrap"
      hasTabularNumbers
      xstyle={[styles.rowStatus, styles.muted]}
    >
      {formatRelativeAge(now / 1000 - lastReplyAt)}
    </Text>
  );
}

// A thread's working status at its row's end: the timer while its turn runs,
// else a spinner while its sub-agents or background terminals still run
// (its own turn is over, but it isn't finished); nothing otherwise. Thread
// rows (`RowStatus`) and the Board row (`BoardRow`) share it.
function WorkingStatus({ threadId }: { threadId: string }) {
  const { active, startedAtMs } = useGenerating(threadId);
  const runningUnder = useRunningUnder(threadId);
  if (active && startedAtMs != null) {
    return <ElapsedTime threadId={threadId} />;
  }
  if (runningUnder) return <Spinner size="sm" aria-label={runningUnder} />;
  return null;
}

// A thread row's end status: the working timer while a turn runs; else a
// spinner while its sub-agents or background terminals still run (its own
// turn is over, but it isn't finished); otherwise the last reply's age, or
// nothing before the first reply.
function RowStatus({ thread }: { thread: ThreadSummary }) {
  const { active, startedAtMs } = useGenerating(thread.id);
  const runningUnder = useRunningUnder(thread.id);
  if ((active && startedAtMs != null) || runningUnder) {
    return <WorkingStatus threadId={thread.id} />;
  }
  if (thread.lastReplyAt == null) return null;
  return <ReplyAge lastReplyAt={thread.lastReplyAt} />;
}

// A warning icon at the start of a thread row saying what the thread needs from
// the user: a shield for an approval, a question mark for a question. In
// the grouped layout it sits in the row's nesting indent (`inIndent`), under
// the project's folder icon, so the title doesn't move.
function ThreadAttention({
  threadId,
  inIndent = false,
}: {
  threadId: string;
  inIndent?: boolean;
}) {
  const awaitingApproval = useAppStore(
    (s) => !!permissionForThread(s.pendingPermissions, threadId),
  );
  const awaitingAnswer = useAppStore(
    (s) => !!elicitationForThread(s.pendingElicitations, threadId),
  );
  if (!awaitingApproval && !awaitingAnswer) return null;
  // No tooltip of its own: the row's hover card says what it's waiting for.
  const [icon, label] = awaitingApproval
    ? [ShieldAlert, "Needs approval"]
    : [QuestionMark, "Has a question"];
  return (
    <HStack
      as="span"
      xstyle={[styles.attention, inIndent && styles.attentionInIndent]}
    >
      <Icon icon={icon} size="sm" color="warning" label={label} />
    </HStack>
  );
}

// The board task a thread was started for, from its project's board (cached
// with the board view's query). Only mounted while the hover card is open.
function HoverCardTask({
  projectRoot,
  taskId,
}: {
  projectRoot: string;
  taskId: string;
}) {
  const task = useBoard(projectRoot, false)?.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  return (
    <>
      <Divider />
      {/* Status, size and priority as separate items with room between
          them, rather than one run-on line. */}
      <HStack gap={4} vAlign="center" wrap="wrap">
        <HStack gap={1.5} vAlign="center">
          <StatusDot
            variant={STATUS_DOT[task.status]}
            label={STATUS_LABELS[task.status]}
          />
          <Text type="supporting" color="secondary">
            {STATUS_LABELS[task.status]}
          </Text>
        </HStack>
        {task.size && (
          <Text type="supporting" color="secondary">
            Size {task.size.toUpperCase()}
          </Text>
        )}
        <PriorityBadge priority={task.priority} />
      </HStack>
    </>
  );
}

// A hover card's line for what a thread is doing that the row's status
// can't say: what still runs under it, or what it's waiting for from you.
// Nothing when neither.
function HoverCardActivity({ threadId }: { threadId: string }) {
  const awaitingApproval = useAppStore(
    (s) => !!permissionForThread(s.pendingPermissions, threadId),
  );
  const awaitingAnswer = useAppStore(
    (s) => !!elicitationForThread(s.pendingElicitations, threadId),
  );
  const runningUnder = useRunningUnder(threadId);
  return (
    <>
      {runningUnder && (
        <HStack gap={1.5} vAlign="center">
          <Spinner size="sm" aria-label="Running" />
          <Text type="supporting">{runningUnder}</Text>
        </HStack>
      )}
      {(awaitingApproval || awaitingAnswer) && (
        <HStack gap={1.5} vAlign="center">
          <Icon
            icon={awaitingApproval ? ShieldAlert : QuestionMark}
            size="sm"
            color="warning"
          />
          <Text type="supporting">
            {awaitingApproval
              ? "Waiting for you to approve an action"
              : "Waiting for your answer"}
          </Text>
        </HStack>
      )}
    </>
  );
}

// A hover card's spend, read while the card is open: a small "Cost" title
// over the thread's own spend (`threadLabel`), its sub-agents' and its side
// threads', each unit apart; a line only once something was reported for it,
// the section only with one.
function HoverCardCost({
  threadId,
  threadLabel,
}: {
  threadId: string;
  threadLabel: string;
}) {
  const spend = ownerSpendLines(useOwnerUsage(threadId));
  if (!spend.thread && !spend.subAgents && !spend.sideThreads) return null;
  return (
    <VStack gap={1.5}>
      <Text type="supporting" color="secondary" weight="medium">
        Cost
      </Text>
      <MetadataList>
        {spend.thread && (
          <MetadataListItem label={threadLabel}>
            <Text hasTabularNumbers>{spend.thread}</Text>
          </MetadataListItem>
        )}
        {spend.subAgents && (
          <MetadataListItem label="Sub-agents">
            <Text hasTabularNumbers>{spend.subAgents}</Text>
          </MetadataListItem>
        )}
        {spend.sideThreads && (
          <MetadataListItem label="Side threads">
            <Text hasTabularNumbers>{spend.sideThreads}</Text>
          </MetadataListItem>
        )}
      </MetadataList>
    </VStack>
  );
}

// What hovering a thread row shows: its whole title, where it runs, what it's
// waiting for, and its task's status, size and priority when it's a task's
// thread. One card
// instead of a tooltip per part of the row.
function ThreadHoverCard({
  thread,
  projectName,
  workspace,
  branchName,
}: {
  thread: ThreadSummary;
  projectName: string;
  workspace: string;
  branchName: string | null;
}) {
  return (
    <VStack gap={3}>
      <Text weight="medium" xstyle={styles.hoverCardText}>
        {threadLabel(thread)}
      </Text>
      <HoverCardActivity threadId={thread.id} />
      <MetadataList>
        <MetadataListItem label="Project">
          <Text xstyle={styles.hoverCardText}>{projectName}</Text>
        </MetadataListItem>
        <MetadataListItem label={thread.projectRoot ? "Worktree" : "Folder"}>
          <Text xstyle={styles.hoverCardText}>{workspace}</Text>
        </MetadataListItem>
        {branchName && (
          <MetadataListItem label="Branch">
            <Text xstyle={styles.hoverCardText}>{branchName}</Text>
          </MetadataListItem>
        )}
        {thread.lastReplyAt != null && (
          <MetadataListItem label="Last reply">
            <Text>{formatDateTime(thread.lastReplyAt * 1000)}</Text>
          </MetadataListItem>
        )}
      </MetadataList>
      <HoverCardCost threadId={thread.id} threadLabel="Thread" />
      {thread.taskId && thread.projectRoot && (
        <HoverCardTask
          projectRoot={thread.projectRoot}
          taskId={thread.taskId}
        />
      )}
    </VStack>
  );
}

// A nav panel row with its options in a `MoreMenu` revealed on hover/focus
// (the shell-side-nav template's ThreadItem), the same items on
// right-click. At rest the ⋯ takes no space, so the title uses the whole
// row and the row's end content (status, counts) sits at its end. On
// hover/focus, or while the menu is open, the ⋯ joins it: SideNavItem
// renders `endContent` inside the row's button and `actions` after it, so it
// reads status, then ⋯. Nothing is hidden for it; only the title truncates
// sooner. `isRevealed` tells the row the ⋯ is showing (the flat thread row
// reserves its room in the title line). The hover/focus state is tracked here
// (not left to the hook's CSS) so the ⋯ and that room change together.
// `dragThreadId` makes the whole row drag that thread onto a composer
// (`lib/threadDrop.ts`); while anything in the row is dragged (that, or the
// flat layout's board row) its hover card stays shut.
function RevealRow({
  menuLabel,
  items,
  hoverCard,
  dragThreadId,
  children,
}: {
  menuLabel: string;
  items: DropdownMenuOption[];
  hoverCard?: ReactNode;
  dragThreadId?: string;
  children: (slots: { actions: ReactNode; isRevealed: boolean }) => ReactNode;
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const isActive = isMenuOpen || isHovered || isFocused;
  const row = (
    <ContextMenu label={menuLabel} menuWidth="auto" items={items}>
      <Stack
        xstyle={[stylex.defaultMarker(), styles.revealRow]}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        onDragStart={() => setIsDragging(true)}
        onDragEnd={() => setIsDragging(false)}
        {...(dragThreadId && threadDragSource(dragThreadId, setIsDragging))}
      >
        {children({
          actions: (
            <RevealedActions isRevealed={isActive}>
              <MoreMenu
                size="sm"
                label={menuLabel}
                onOpenChange={setIsMenuOpen}
                items={items}
              />
            </RevealedActions>
          ),
          isRevealed: isActive,
        })}
      </Stack>
    </ContextMenu>
  );
  if (!hoverCard) return row;
  // Not while its menu is open, so the card doesn't sit over the menu.
  return (
    <HoverCard
      content={hoverCard}
      placement="end"
      alignment="start"
      delay={600}
      focusTrigger="never"
      isEnabled={!isMenuOpen && !isDragging}
      hasHoverIndication={false}
      xstyle={styles.hoverCard}
    >
      {row}
    </HoverCard>
  );
}

// In the flat layout (`hasProjectLine`) the row adds a second line,
// project · branch, since no project group header says which project it's
// from. `SideNavItem` takes a string label only, so that row is Astryx's
// two-line `Item` instead. A Done row (`isDone`, the Done group) is the same
// row — title, hover card, status — with "Mark as not done" in its menu, and
// stays one line in the secondary tone so it reads quieter than open threads.
// `memo`'d, with callbacks that take the thread (stable in `NavPanel`),
// so a nav panel re-render (a thread's title or recency changing) re-renders
// only the rows whose thread changed.
const ThreadRow = memo(function ThreadRow({
  thread,
  projectName,
  hasProjectLine,
  isSelected,
  isDone = false,
  onOpen,
  onDelete,
  onToggleDone,
  onMention,
  onExportDemo,
}: {
  thread: ThreadSummary;
  projectName: string;
  hasProjectLine: boolean;
  isSelected: boolean;
  isDone?: boolean;
  onOpen: (id: string) => void;
  onDelete: (thread: ThreadSummary) => void;
  // Mark as done, or (`isDone`) as not done.
  onToggleDone: (id: string) => void;
  // "Mention in thread": its `@thread:` token into the message box.
  onMention: (id: string) => void;
  // Debug mode's "Export as demo scenario" (absent while it's off).
  onExportDemo?: ExportDemoScenario;
}) {
  const onClick = () => onOpen(thread.id);
  // Start reading the transcript on press, ahead of the click (see
  // `PRESS_REUSE_MS`). Not the open thread's: it's already on screen.
  const onPointerDown = () => {
    if (!isSelected && needsHistoryPrefetch(thread.id)) {
      prefetchThreadHistory(thread.id, PRESS_REUSE_MS).catch(() => {});
    }
  };
  // Live — same watcher-backed hook `CheckoutBar` uses, so a branch switch
  // made from there (or from outside the app entirely) shows up here too.
  const checkoutPath = thread.worktreePath ?? thread.projectRoot;
  const branchName = useCurrentGitBranch(checkoutPath);
  const { active, startedAtMs } = useGenerating(thread.id);
  const runningUnder = useRunningUnder(thread.id);
  const workspace = thread.worktreePath
    ? (thread.worktreePath.split(/[\\/]/).filter(Boolean).pop() ??
      thread.worktreePath)
    : thread.projectRoot
      ? "Project checkout"
      : "Home folder";
  // Only while there's something to show: an empty end slot still adds a
  // row gap.
  const hasStatus =
    (active && startedAtMs != null) ||
    runningUnder !== "" ||
    thread.lastReplyAt != null;
  return (
    <RevealRow
      menuLabel="Thread options"
      dragThreadId={thread.id}
      hoverCard={
        <ThreadHoverCard
          thread={thread}
          projectName={projectName}
          workspace={workspace}
          branchName={branchName}
        />
      }
      items={[
        isDone
          ? {
              label: "Mark as not done",
              icon: <Undo2 size={14} />,
              onClick: () => onToggleDone(thread.id),
            }
          : {
              label: "Mark as done",
              icon: <Check size={14} />,
              onClick: () => onToggleDone(thread.id),
            },
        {
          label: "Mention in thread",
          icon: <AtSign size={14} />,
          onClick: () => onMention(thread.id),
        },
        ...(onExportDemo
          ? [
              { type: "divider" as const },
              {
                label: "Export as demo scenario…",
                icon: <Clapperboard size={14} />,
                onClick: () => onExportDemo(thread, { scrub: true }),
              },
              {
                label: "Export as demo scenario, unscrubbed…",
                icon: <Clapperboard size={14} />,
                onClick: () => onExportDemo(thread, { scrub: false }),
              },
            ]
          : []),
        { type: "divider" },
        {
          label: "Delete thread",
          icon: <Trash2 size={14} />,
          variant: "destructive",
          onClick: () => onDelete(thread),
        },
      ]}
    >
      {({ actions, isRevealed }) => {
        const status = <RowStatus thread={thread} />;
        return hasProjectLine && !isDone ? (
          <>
            <Item
              // Styled like a grouped thread row (the theme's side-nav-item
              // settings don't reach Item, and an `item` theme change would
              // hit every menu and list): 14px weight-500 label in primary
              // (`threadTitle`); the description a step smaller, muted:
              // project on the left, branch on the right.
              // The status and ⋯ sit on the title line, so only the title
              // truncates for them and the second line keeps the full width.
              label={
                <HStack gap={1.5} vAlign="center">
                  <ThreadAttention threadId={thread.id} />
                  <Text
                    weight="medium"
                    maxLines={1}
                    hasTruncateTooltip={false}
                    xstyle={[
                      styles.rowLabel,
                      styles.flatTitle,
                      isSelected && styles.rowLabelOn,
                    ]}
                  >
                    {threadTitle(thread)}
                  </Text>
                  {status}
                  {isRevealed && (
                    <HStack as="span" xstyle={styles.flatActionsSlot}>
                      {null}
                    </HStack>
                  )}
                </HStack>
              }
              description={
                <HStack gap={2} hAlign="between" vAlign="center">
                  <Text
                    type="supporting"
                    size="sm"
                    color="secondary"
                    maxLines={1}
                    hasTruncateTooltip={false}
                    xstyle={[styles.projectName, styles.muted]}
                  >
                    {projectName}
                  </Text>
                  {branchName && (
                    <Text
                      type="supporting"
                      size="sm"
                      color="secondary"
                      maxLines={1}
                      hasTruncateTooltip={false}
                      xstyle={[styles.branchName, styles.muted]}
                    >
                      {branchName}
                    </Text>
                  )}
                </HStack>
              }
              isSelected={isSelected}
              onClick={onClick}
              onPointerDown={onPointerDown}
            />
            {/* Outside the Item (no end slot, so no gap before one), over the
              title line's reserved slot. */}
            <HStack as="span" xstyle={styles.flatActions}>
              {actions}
            </HStack>
          </>
        ) : (
          <SideNavItem
            label={threadTitle(thread)}
            icon={<ThreadAttention threadId={thread.id} inIndent />}
            isSelected={isSelected}
            onClick={onClick}
            onPointerDown={onPointerDown}
            endContent={hasStatus ? status : undefined}
            actions={actions}
            // Done rows recede to the muted tone.
            xstyle={titleTone(isDone)}
          />
        );
      }}
    </RevealRow>
  );
});

// Whether a project thread has a working status to show, as a thread row
// shows it: the timer while its turn runs, a spinner while only its
// sub-agents or background commands do. Never a reply age: the board isn't a
// thread to catch up on. Its rows put `WorkingStatus` in their end slot only
// while this holds, as an empty end slot still adds a row gap.
function useIsWorking(threadId: string | undefined): boolean {
  const { active, startedAtMs } = useGenerating(threadId ?? "");
  const runningUnder = useRunningUnder(threadId);
  return (active && startedAtMs != null) || runningUnder !== "";
}

// A project's icon for its nav panel row: the image its folder uses as one
// (`useProjectIcon`, `project_icon.rs`), else the folder icon, which
// `SideNavItem` sizes and tints like any row icon.
function projectIcon(src: string | null, name: string): ReactNode | IconType {
  return src ? (
    <Avatar
      src={src}
      name={name}
      alt=""
      size={16}
      shape="rounded"
      tooltip={false}
    />
  ) : (
    Folder
  );
}

// A row that opens a project's board view (the Board and Project thread
// tabs): Board, first in a project's flyout on the icon rail, or (in the flat
// layout) a row of the Projects section named after its project. Expanded and
// grouped, the project's own row does this instead (`ProjectGroup`). The view
// is the project's board thread (`threadId`, once it exists), so the row
// shows that thread's working status (`useIsWorking`) before the ⋯
// (SideNavItem puts `actions` last). No task counts: they competed with the
// thread rows' status for attention; the board itself shows them. Once that
// thread exists the row drags it onto a composer (`lib/threadDrop.ts`).
function BoardRow({
  project,
  threadId,
  isSelected,
  onClick,
  actions,
}: {
  // The flat layout's row: named after this project, with its icon, instead
  // of Board.
  project?: RecentProject;
  threadId: string | undefined;
  isSelected: boolean;
  onClick: () => void;
  actions?: ReactNode;
}) {
  const isWorking = useIsWorking(threadId);
  const iconSrc = useProjectIcon(project?.path ?? "");
  return (
    <SideNavItem
      label={project?.name ?? "Board"}
      icon={project ? projectIcon(iconSrc, project.name) : LayoutDashboard}
      isSelected={isSelected}
      onClick={onClick}
      actions={actions}
      {...(threadId && threadDragSource(threadId))}
      endContent={
        threadId && isWorking ? (
          <WorkingStatus threadId={threadId} />
        ) : undefined
      }
    />
  );
}

// What pointing at a project's row shows, like a thread row's card: the
// project's name, what its project thread is doing or waiting for
// (`boardThreadId`, once it exists), its folder and branch, how many open
// threads it has, its board's tasks by column (Done left out), when the
// project thread last replied and what that thread spent. Only mounted while
// the card is open, so none of it is read before.
function ProjectHoverCard({
  project,
  boardThreadId,
}: {
  project: RecentProject;
  boardThreadId: string | undefined;
}) {
  const boardThread = useThreadSummary(boardThreadId);
  const branchName = useCurrentGitBranch(project.path);
  const openThreads = useThreads().filter(
    (t) => t.projectRoot === project.path && !t.done && t.role !== "project",
  ).length;
  const board = useBoardSummaries().find((b) => b.projectRoot === project.path);
  const tasks = board
    ? (
        [
          [board.inProgress, "in progress"],
          [board.review, "in review"],
          [board.todo, "todo"],
          [board.backlog, "in backlog"],
        ] as const
      )
        .filter(([n]) => n > 0)
        .map(([n, label]) => `${n} ${label}`)
        .join(" · ")
    : "";
  return (
    <VStack gap={3}>
      <Text weight="medium" xstyle={styles.hoverCardText}>
        {project.name}
      </Text>
      {boardThread && <HoverCardActivity threadId={boardThread.id} />}
      <MetadataList>
        <MetadataListItem label="Folder">
          <Text xstyle={styles.hoverCardText}>{project.path}</Text>
        </MetadataListItem>
        {branchName && (
          <MetadataListItem label="Branch">
            <Text xstyle={styles.hoverCardText}>{branchName}</Text>
          </MetadataListItem>
        )}
        <MetadataListItem label="Threads">
          <Text hasTabularNumbers>
            {openThreads === 0 ? "None open" : `${openThreads} open`}
          </Text>
        </MetadataListItem>
        {tasks && (
          <MetadataListItem label="Tasks">
            <Text hasTabularNumbers xstyle={styles.hoverCardText}>
              {tasks}
            </Text>
          </MetadataListItem>
        )}
        {boardThread?.lastReplyAt != null && (
          <MetadataListItem label="Last reply">
            <Text>{formatDateTime(boardThread.lastReplyAt * 1000)}</Text>
          </MetadataListItem>
        )}
      </MetadataList>
      {boardThread && (
        <HoverCardCost threadId={boardThread.id} threadLabel="Project thread" />
      )}
    </VStack>
  );
}

// A project group in the nav panel. Its header row is the project's board:
// named after the project, it opens the board view (the Board and Project
// thread tabs), is selected while that's the active thread, shows the
// project thread's working status (`useIsWorking`) and, once that thread
// exists, drags it onto a composer (`lib/threadDrop.ts`). It has a ⋯ menu
// (Mention in thread, Remove project) revealed on hover/focus, like a thread
// row's, and the same menu on right-click. Unlike `RevealRow`, the reveal
// and right-click are wired to the header row alone (via `SideNavItem`'s
// rest props, which land on its primary element), so pointing at or
// right-clicking one of the group's threads doesn't bring up the project's
// menu.
//
// Folding: the row's folder icon gives way to a chevron (right when folded,
// down when open) while the pointer is over the row or it has keyboard
// focus, in the same box, so nothing shifts. The row is a button, so the
// chevron can't be one (a button in a button is invalid): like a tab's ×
// (`StripTab`), it's a button-role element in the icon slot with its own
// name and tooltip and no tab stop. The keyboard path is ArrowRight /
// ArrowLeft on the row, announced through `aria-keyshortcuts`. No
// `collapsible`: that always draws a chevron at the row's end. A folded
// group just renders no children.
//
// Pointing at the row (not its threads) opens its hover card
// (`ProjectHoverCard`), after the same delay as a thread row's, but not while
// its menu is open or it's being dragged. HoverCard has no anchor of its own
// and wraps the whole group here, so the card is opened by hand from the
// row's own hover; placed at the group's end, aligned to its start, it sits
// beside the row.
//
// On the icon rail the row is the folder's flyout trigger instead, so the
// caller puts a Board row (`BoardRow`) first in `children`, before the
// threads; folding doesn't apply there.
function ProjectGroup({
  project,
  boardThreadId,
  isBoardSelected,
  onOpenBoard,
  onMention,
  isCollapsed,
  onCollapsedChange,
  onRemove,
  children,
  isRail,
}: {
  project: RecentProject;
  // The project's board thread, once it exists.
  boardThreadId: string | undefined;
  isBoardSelected: boolean;
  onOpenBoard: () => void;
  onMention: (threadId: string) => void;
  isCollapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onRemove: () => void;
  children: ReactNode;
  // The nav panel is the icon rail, where the group is a flyout.
  isRail: boolean;
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isKeyboardFocused, setIsKeyboardFocused] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isCardOpen, setIsCardOpen] = useState(false);
  const toggleRef = useRef<HTMLElement>(null);
  const wantsCard = isHovered && !isMenuOpen && !isDragging && !isRail;
  useEffect(() => {
    if (!wantsCard) {
      setIsCardOpen(false);
      return;
    }
    const id = setTimeout(() => setIsCardOpen(true), 600);
    return () => clearTimeout(id);
  }, [wantsCard]);
  const isWorking = useIsWorking(boardThreadId);
  const restIcon = projectIcon(useProjectIcon(project.path), project.name);
  const focusProps = {
    onFocus: () => setIsFocused(true),
    onBlur: () => setIsFocused(false),
  };
  if (isRail) {
    return (
      <SideNavItem label={project.name} icon={restIcon} collapsible={false}>
        {children}
      </SideNavItem>
    );
  }
  const toggle = () => onCollapsedChange(!isCollapsed);
  const toggleLabel = isCollapsed ? "Expand project" : "Collapse project";
  const icon =
    isHovered || isKeyboardFocused ? (
      <>
        <HStack
          as="span"
          ref={toggleRef}
          role="button"
          tabIndex={-1}
          aria-label={toggleLabel}
          align="center"
          // No drag, no press feedback, no focus move off the row.
          onPointerDown={(e: React.PointerEvent) => {
            if (e.button === 0) e.stopPropagation();
          }}
          onMouseDown={(e: React.MouseEvent) => {
            if (e.button === 0) e.preventDefault();
          }}
          onClick={(e: React.MouseEvent) => {
            e.stopPropagation();
            toggle();
          }}
        >
          <Icon
            icon={isCollapsed ? ChevronRight : ChevronDown}
            size="sm"
            color="secondary"
          />
        </HStack>
        <Tooltip anchorRef={toggleRef} content={toggleLabel} />
      </>
    ) : (
      restIcon
    );
  return (
    <HoverCard
      content={
        <ProjectHoverCard project={project} boardThreadId={boardThreadId} />
      }
      isOpen={isCardOpen}
      placement="end"
      alignment="start"
      focusTrigger="never"
      hasHoverIndication={false}
      xstyle={styles.hoverCard}
    >
      <Stack>
        <SideNavItem
          label={project.name}
          icon={icon}
          isSelected={isBoardSelected}
          onClick={onOpenBoard}
          // `collapsible={false}`: with children, the default still adds a
          // separate chevron toggle. Astryx then clears `aria-expanded` on the
          // row, so the fold state is announced as a description instead.
          collapsible={false}
          aria-description={isCollapsed ? "Collapsed" : "Expanded"}
          aria-keyshortcuts="ArrowRight ArrowLeft"
          onKeyDown={(e: React.KeyboardEvent) => {
            if (e.key === "ArrowRight" && isCollapsed) {
              e.preventDefault();
              onCollapsedChange(false);
            } else if (e.key === "ArrowLeft" && !isCollapsed) {
              e.preventDefault();
              onCollapsedChange(true);
            }
          }}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          onContextMenu={(e: React.MouseEvent) => {
            e.preventDefault();
            setIsMenuOpen(true);
          }}
          onFocus={(e: React.FocusEvent<HTMLElement>) => {
            setIsFocused(true);
            // Keyboard focus only: a click also focuses the row, and that
            // shouldn't leave its chevron showing once the pointer moves off.
            setIsKeyboardFocused(e.currentTarget.matches(":focus-visible"));
          }}
          onBlur={() => {
            setIsFocused(false);
            setIsKeyboardFocused(false);
          }}
          {...(boardThreadId && threadDragSource(boardThreadId, setIsDragging))}
          endContent={
            boardThreadId && isWorking ? (
              <WorkingStatus threadId={boardThreadId} />
            ) : undefined
          }
          actions={
            <HStack
              as="span"
              onMouseEnter={() => setIsHovered(true)}
              onMouseLeave={() => setIsHovered(false)}
              {...focusProps}
            >
              <RevealedActions
                isRevealed={isMenuOpen || isHovered || isFocused}
              >
                <MoreMenu
                  size="sm"
                  label="Project options"
                  isMenuOpen={isMenuOpen}
                  onOpenChange={setIsMenuOpen}
                  items={[
                    ...(boardThreadId
                      ? [
                          {
                            label: "Mention in thread",
                            icon: <AtSign size={14} />,
                            onClick: () => onMention(boardThreadId),
                          },
                          { type: "divider" as const },
                        ]
                      : []),
                    {
                      label: "Remove project",
                      icon: <FolderMinus size={14} />,
                      variant: "destructive",
                      onClick: onRemove,
                    },
                  ]}
                />
              </RevealedActions>
            </HStack>
          }
        >
          {!isCollapsed && children}
        </SideNavItem>
      </Stack>
    </HoverCard>
  );
}

// Which ends of a scroll box have more scrolled out of view, kept current on
// scroll and whenever the box or its content changes size.
function useScrollEdges(
  viewportRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  isActive: boolean,
) {
  const [edges, setEdges] = useState({ above: false, below: false });
  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!isActive || !viewport || !content) return;
    const update = () => {
      const above = viewport.scrollTop > 0;
      const below =
        viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1;
      setEdges((e) =>
        e.above === above && e.below === below ? e : { above, below },
      );
    };
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(content);
    return () => {
      viewport.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [viewportRef, contentRef, isActive]);
  return edges;
}

// A section's list that scrolls on its own under the section's fixed title,
// with a fade at whichever edge has more out of view. Inactive (the icon
// rail), it's a plain column and the side nav scrolls as a whole.
function ScrollList({
  isActive,
  children,
}: {
  isActive: boolean;
  children: ReactNode;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const { above, below } = useScrollEdges(viewportRef, contentRef, isActive);
  return (
    <VStack xstyle={isActive && styles.scrollFrame}>
      {isActive && (
        <VStack
          aria-hidden
          xstyle={[
            styles.scrollFade,
            styles.scrollFadeTop,
            above && styles.scrollFadeShown,
          ]}
        />
      )}
      <VStack ref={viewportRef} xstyle={isActive && styles.scrollViewport}>
        {/* The section body's own gap, which this one child takes over. */}
        <VStack ref={contentRef} gap={0.5}>
          {children}
        </VStack>
      </VStack>
      {isActive && (
        <VStack
          aria-hidden
          xstyle={[
            styles.scrollFade,
            styles.scrollFadeBottom,
            below && styles.scrollFadeShown,
          ]}
        />
      )}
    </VStack>
  );
}

// Only the most recently done threads show until "Show all", so a long
// backlog doesn't fill the open Done group.
const NO_THREADS: ThreadSummary[] = [];

const DEFAULT_VISIBLE_DONE = 5;

const basename = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export default function NavPanel({
  resizable,
  collapse,
}: {
  // The nav panel's width and collapse state (`App.tsx`).
  resizable: ResizableRegion;
  // Shared with the top band's expand toggle (`navPanelCollapse.ts`).
  collapse: NavPanelCollapse;
}) {
  // The row being switched to is selected from the click on, not once the
  // switch is done (`switchingTo`).
  const activeThreadId = useAppStore((s) => s.switchingTo ?? s.activeThreadId);
  const allThreads = useThreads();
  const recentProjects = useAppStore((s) => s.recentProjects);
  const openThread = useAppStore((s) => s.openThread);
  const openProjectBoard = useAppStore((s) => s.openProjectBoard);
  const taskThreads = usePreference("sidebarTaskThreads");
  const isFlat = usePreference("sidebarLayout") === "flat";
  const setPreferences = useSetPreferences();
  const deleteThread = useAppStore((s) => s.deleteThread);
  const [pendingDelete, setPendingDelete] = useState<ThreadSummary | null>(
    null,
  );
  const [pendingRemove, setPendingRemove] = useState<RecentProject | null>(
    null,
  );
  const setThreadDone = useAppStore((s) => s.setThreadDone);
  const { finishThread, dialog: finishDialog } = useFinishTask();
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const collapsedProjects = useAppStore((s) => s.navPanelCollapsedProjects);
  const setProjectCollapsed = useAppStore((s) => s.setNavPanelProjectCollapsed);
  const isDoneOpen = useAppStore((s) => s.navPanelDoneOpen);
  const setDoneOpen = useAppStore((s) => s.setNavPanelDoneOpen);
  const addPendingPermission = useAppStore((s) => s.addPendingPermission);
  const resolvePendingPermission = useAppStore(
    (s) => s.resolvePendingPermission,
  );
  const addPendingElicitation = useAppStore((s) => s.addPendingElicitation);
  const resolvePendingElicitation = useAppStore(
    (s) => s.resolvePendingElicitation,
  );
  const [doneExpanded, setDoneExpanded] = useState(false);
  // All but the five most recently opened projects sit behind "More
  // projects" while the nav panel is expanded (`lib/navPanelProjects.ts`).
  const [moreExpanded, setMoreExpanded] = useState(false);
  const projectRoot = useAppStore((s) => s.projectRoot);
  const lastOpened = useProjectLastOpened();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const latest = await api.checkForUpdate().catch(() => null);
      if (!cancelled) setUpdate(latest);
    };
    void check();
    const interval = window.setInterval(() => void check(), 4 * 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  // One global event carrying its own `threadId` (see
  // `tools::request_permission`), same shape as `thread://generating` — so
  // this only needs one listener each, not one per known thread.
  // Still lives here rather than e.g. `App.tsx` so it's colocated with the
  // other always-mounted, cross-thread state this component already
  // owns.
  useEffect(() => {
    const unlistens = [
      listen<PermissionRequestPayload>("permission://request", (e) => {
        addPendingPermission(e.payload);
      }),
      listen<{ id: string }>("permission://resolved", (e) => {
        resolvePendingPermission(e.payload.id);
      }),
      listen<ElicitationRequestPayload>("elicitation://request", (e) => {
        addPendingElicitation(e.payload);
      }),
      listen<{ id: string }>("elicitation://resolved", (e) => {
        resolvePendingElicitation(e.payload.id);
      }),
    ];
    return () => {
      unlistens.forEach((u) => {
        u.then((f) => f());
      });
    };
  }, [
    addPendingPermission,
    resolvePendingPermission,
    addPendingElicitation,
    resolvePendingElicitation,
  ]);

  // The lists the nav panel shows, worked out once per change to what they're
  // made of rather than on every render (a hover, a menu opening).
  const {
    doneThreads,
    projects,
    openByProject,
    flatThreads,
    looseThreads,
    boardThreads,
    latestByProject,
  } = useMemo(() => {
    const isTaskThread = (c: ThreadSummary) => c.taskId !== null;
    const byRecency = (a: ThreadSummary, b: ThreadSummary) =>
      b.updatedAt - a.updatedAt;
    // Board threads show as their project's Board row, never as a thread row.
    const threads = allThreads.filter(
      (c) =>
        c.role !== "project" && !(taskThreads === "hide" && isTaskThread(c)),
    );
    const openThreads = threads.filter((c) => !c.done).sort(byRecency);
    const doneThreads = threads.filter((c) => c.done).sort(byRecency);
    // Known projects in their usual order, then any project a thread
    // still points at that was forgotten from the list.
    const known = new Set(recentProjects.map((p) => p.path));
    const projects: RecentProject[] = [
      ...recentProjects,
      ...[
        ...new Set(
          allThreads.flatMap((c) => (c.projectRoot ? [c.projectRoot] : [])),
        ),
      ]
        .filter((root) => !known.has(root))
        .map((root) => ({ path: root, name: basename(root) })),
    ];
    // "Grouped at the top" puts task threads first in each project, or first
    // in the one list when the nav panel is flat.
    const taskThreadsFirst = (list: ThreadSummary[]) =>
      taskThreads === "top"
        ? [
            ...list.filter(isTaskThread),
            ...list.filter((c) => !isTaskThread(c)),
          ]
        : list;
    const openByProject = new Map<string, ThreadSummary[]>();
    for (const c of openThreads) {
      if (c.projectRoot === null) continue;
      const list = openByProject.get(c.projectRoot);
      if (list) list.push(c);
      else openByProject.set(c.projectRoot, [c]);
    }
    for (const [root, list] of openByProject) {
      openByProject.set(root, taskThreadsFirst(list));
    }
    const boardThreads = new Map<string, ThreadSummary>();
    const latestByProject = new Map<string, number>();
    for (const c of allThreads) {
      if (c.projectRoot === null) continue;
      if (c.role === "project" && !boardThreads.has(c.projectRoot)) {
        boardThreads.set(c.projectRoot, c);
      }
      latestByProject.set(
        c.projectRoot,
        Math.max(latestByProject.get(c.projectRoot) ?? 0, c.updatedAt),
      );
    }
    return {
      openThreads,
      doneThreads,
      projects,
      openByProject,
      flatThreads: taskThreadsFirst(openThreads),
      // Threads with no project: their own Threads section above the projects
      // in the grouped layout; in the flat one they're in the one list.
      looseThreads: openThreads.filter((c) => c.projectRoot === null),
      boardThreads,
      latestByProject,
    };
  }, [allThreads, taskThreads, recentProjects]);
  const visibleDoneThreads = doneExpanded
    ? doneThreads
    : doneThreads.slice(0, DEFAULT_VISIBLE_DONE);
  const boardThreadFor = (root: string) => boardThreads.get(root);
  const threadsFor = (root: string) => openByProject.get(root) ?? NO_THREADS;
  const projectName = (root: string) =>
    projects.find((p) => p.path === root)?.name ?? basename(root);
  // A project's last use: when it was last opened, or for one the database
  // has no row for, its latest thread.
  const recency = (root: string) =>
    lastOpened.get(root) ?? latestByProject.get(root) ?? 0;
  const split = splitNavPanelProjects(projects, recency, projectRoot);
  // The rail shows every project's folder; expanded, the less recent ones
  // fold away behind "More projects", listed after the shown ones.
  const moreCount = split.more.length;
  const visibleProjects =
    collapse.isCollapsed || moreExpanded
      ? [...split.visible, ...split.more]
      : split.visible;

  // Flat: the Projects list's rows (the "More projects" button counts as
  // one), for its minimum height.
  const projectRowCount = visibleProjects.length + (moreCount > 0 ? 1 : 0);
  const projectsMinStyle =
    projectRowCount >= 3
      ? styles.projectsMin3
      : projectRowCount === 2
        ? styles.projectsMin2
        : projectRowCount === 1
          ? styles.projectsMin1
          : null;

  const filterMenu = (
    <DropdownMenu
      placement="below"
      alignment="end"
      button={{
        label: "Filter the nav panel",
        variant: "ghost",
        size: "sm",
        icon: <Icon icon={ListFilter} size="sm" />,
        isIconOnly: true,
        xstyle: taskThreads !== "all" ? styles.filterOn : undefined,
      }}
      hasChevron={false}
    >
      <DropdownMenuGroup title="Threads">
        <DropdownMenuRadioGroup
          label="Threads"
          value={isFlat ? "flat" : "project"}
          onChange={(value) =>
            setPreferences({
              sidebarLayout: value as Preferences["sidebarLayout"],
            })
          }
        >
          <DropdownMenuRadioItem value="project" label="Grouped by project" />
          <DropdownMenuRadioItem value="flat" label="Flat list" />
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuGroup title="Task threads">
        <DropdownMenuRadioGroup
          label="Task threads"
          value={taskThreads}
          onChange={(value) =>
            setPreferences({
              sidebarTaskThreads: value as Preferences["sidebarTaskThreads"],
            })
          }
        >
          <DropdownMenuRadioItem value="all" label="Mixed in" />
          <DropdownMenuRadioItem value="top" label="Grouped at the top" />
          <DropdownMenuRadioItem value="hide" label="Hidden" />
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    </DropdownMenu>
  );

  // Stable row callbacks for the `memo`'d `ThreadRow`s;
  // `finishThread` is read through a ref since it isn't stable.
  const finishRef = useRef(finishThread);
  useEffect(() => {
    finishRef.current = finishThread;
  });
  const openRow = useCallback(
    (id: string) => void openThread(id),
    [openThread],
  );
  const finishRow = useCallback((id: string) => void finishRef.current(id), []);
  const reopenRow = useCallback(
    (id: string) => setThreadDone(id, false),
    [setThreadDone],
  );
  const mentionThread = useMentionThread();
  const exportDemo = useExportDemoScenario() ?? undefined;

  const threadRow = (c: ThreadSummary) => (
    <ThreadRow
      key={c.id}
      thread={c}
      projectName={c.projectRoot ? projectName(c.projectRoot) : "No project"}
      hasProjectLine={isFlat}
      isSelected={c.id === activeThreadId}
      onOpen={openRow}
      onDelete={setPendingDelete}
      onToggleDone={finishRow}
      onMention={mentionThread}
      onExportDemo={exportDemo}
    />
  );

  return (
    <SideNav
      aria-label="Threads"
      xstyle={styles.rail}
      resizable={resizable}
      collapsible={{ hasButton: false }}
      header={
        // The collapse toggle sits beside the logo; the heading hides its end
        // slot while collapsed, when the toggle leads the centre's top band.
        <SideNavHeading
          heading="ai leash"
          icon={
            <Avatar
              src="/logo.svg"
              name="ai leash"
              size="sm"
              shape="rounded"
              tooltip={false}
            />
          }
          headerEndContent={
            <HStack gap={2} vAlign="center">
              {BUILD_LABEL && (
                <Token size="sm" color="orange" label={BUILD_LABEL} />
              )}
              <Tooltip
                content={withShortcut("Collapse nav panel", "toggleNavPanel")}
                hasHoverIndication={false}
              >
                <SideNavCollapseButton
                  size="sm"
                  label="Collapse nav panel"
                  xstyle={styles.collapseButton}
                />
              </Tooltip>
            </HStack>
          }
        />
      }
      footer={
        // Done is pinned here, just above Settings, so it stays put however
        // long the projects/threads above it get (#69); only `children` scroll.
        <>
          {doneThreads.length > 0 && (
            <>
              <SideNavSection title="Done" isHeaderHidden>
                <SideNavItem
                  label="Done"
                  icon={Archive}
                  collapsible={false}
                  onClick={() => setDoneOpen(!isDoneOpen)}
                  aria-description={isDoneOpen ? "Expanded" : "Collapsed"}
                  endContent={
                    <Text
                      type="supporting"
                      hasTabularNumbers
                      xstyle={styles.muted}
                    >
                      {doneThreads.length}
                    </Text>
                  }
                >
                  {(collapse.isCollapsed || isDoneOpen) && (
                    <VStack gap={1} xstyle={[styles.nested, styles.doneList]}>
                      {visibleDoneThreads.map((c) => (
                        <ThreadRow
                          key={c.id}
                          thread={c}
                          projectName={
                            c.projectRoot
                              ? projectName(c.projectRoot)
                              : "No project"
                          }
                          hasProjectLine={false}
                          isSelected={c.id === activeThreadId}
                          isDone
                          onOpen={openRow}
                          onDelete={setPendingDelete}
                          onToggleDone={reopenRow}
                          onMention={mentionThread}
                          onExportDemo={exportDemo}
                        />
                      ))}
                      {doneThreads.length > DEFAULT_VISIBLE_DONE && (
                        <Button
                          variant="ghost"
                          size="sm"
                          label={
                            doneExpanded
                              ? "Show less"
                              : `Show all (${doneThreads.length})`
                          }
                          onClick={() => setDoneExpanded((v) => !v)}
                          xstyle={styles.showMore}
                        />
                      )}
                    </VStack>
                  )}
                </SideNavItem>
              </SideNavSection>
              {/* A rule between Done and Settings. */}
              <Divider />
            </>
          )}
          <SideNavSection title="App" isHeaderHidden>
            {/* The agents' quota, in the same list as Settings so it takes
                the list's own spacing (Settings > Usage turns it off); too
                narrow for the collapsed rail. */}
            {!collapse.isCollapsed && <UsageNavPanelCards />}
            {update && (
              // A green icon and label, so a new release is noticed without
              // shouting; green is the "good news" role. No version number:
              // releases aren't versioned for users yet.
              <SideNavItem
                label="Update available"
                icon={<Icon icon={Download} color="success" />}
                xstyle={styles.updateRow as StyleXStyles}
                onClick={() => void openUrl(update.url)}
              />
            )}
            <SideNavItem
              label="Settings"
              icon={SettingsIcon}
              onClick={() => setSettingsModalOpen(true)}
            />
          </SideNavSection>
        </>
      }
    >
      <VStack xstyle={collapse.isCollapsed ? styles.navRail : styles.navFill}>
        {/* Same order as the shell-side-nav template: the menu, the projects
          (and, flat, a rule and the threads). No rule under the menu: its
          outlined buttons already set it apart. Done is in the footer. */}
        <SideNavSection title="Menu" isHeaderHidden>
          {/* One compact toolbar line of ghost buttons with a hairline
              outline, so the chrome stays quiet next to the threads: Search
              fills the line (its Ctrl+K badge says it's the place to type),
              then New thread and Add project as square icon buttons with
              tooltips. The collapsed rail has no
              room for a line, so there they're icon rows. */}
          {collapse.isCollapsed ? (
            <>
              <SideNavItem
                label="Search"
                icon={Search}
                onClick={() => setCommandPaletteOpen(true)}
              />
              <SideNavItem
                label="New thread"
                icon={SquarePen}
                onClick={() => void startNewThread()}
              />
              <SideNavItem
                label="Add project"
                icon={FolderPlus}
                onClick={() => void pickAndAddProject()}
              />
            </>
          ) : (
            <HStack gap={1} vAlign="center">
              <StackItem size="fill">
                <Button
                  variant="ghost"
                  width="100%"
                  label="Search"
                  onClick={() => setCommandPaletteOpen(true)}
                  xstyle={[styles.searchButton, styles.outlined]}
                >
                  <HStack
                    as="span"
                    align="center"
                    gap={2}
                    xstyle={styles.searchContent}
                  >
                    <Icon icon={Search} size="sm" />
                    <Text>Search</Text>
                    <StackItem size="fill" />
                    <Kbd keys={kbdKeys(SHORTCUTS.palette.keys)} />
                  </HStack>
                </Button>
              </StackItem>
              <Button
                variant="ghost"
                isIconOnly
                label="New thread"
                tooltip={withShortcut("New thread", "newThread")}
                icon={<Icon icon={SquarePen} size="sm" />}
                onClick={() => void startNewThread()}
                xstyle={styles.outlined}
              />
              <Button
                variant="ghost"
                isIconOnly
                label="Add project"
                tooltip="Add project"
                icon={<Icon icon={FolderPlus} size="sm" />}
                onClick={() => void pickAndAddProject()}
                xstyle={styles.outlined}
              />
            </HStack>
          )}
        </SideNavSection>
        {!isFlat && looseThreads.length > 0 && (
          <>
            {/* Threads with no project, above the projects. Only while there
              are some: New thread, then No project in its picker, is the way in. */}
            <SideNavSection
              title="Threads"
              xstyle={
                !collapse.isCollapsed && [styles.fillSection, styles.threadsMax]
              }
            >
              <ScrollList isActive={!collapse.isCollapsed}>
                {collapse.isCollapsed ? (
                  // On the icon rail, one icon with a flyout, like the flat
                  // layout's Threads.
                  <SideNavItem
                    label="Threads"
                    icon={MessagesSquare}
                    collapsible={false}
                  >
                    <VStack gap={1} xstyle={styles.nested}>
                      {looseThreads.map(threadRow)}
                    </VStack>
                  </SideNavItem>
                ) : (
                  <VStack gap={1} xstyle={styles.nested}>
                    {looseThreads.map(threadRow)}
                  </VStack>
                )}
              </ScrollList>
            </SideNavSection>
            <Divider />
          </>
        )}
        <SideNavSection
          title="Projects"
          endContent={filterMenu}
          xstyle={
            !collapse.isCollapsed && [
              styles.fillSection,
              isFlat && projectsMinStyle,
            ]
          }
        >
          <ScrollList isActive={!collapse.isCollapsed}>
            {projects.length === 0 && !collapse.isCollapsed && (
              <Text
                type="supporting"
                color="secondary"
                xstyle={styles.emptyNote}
              >
                No projects yet
              </Text>
            )}
            {visibleProjects.map((p) => {
              const boardThread = boardThreadFor(p.path);
              if (isFlat) {
                // Flat: each project is just its board, named after it, with the
                // project's ⋯ menu; its threads are in the Threads section below.
                return (
                  <RevealRow
                    key={p.path}
                    menuLabel="Project options"
                    hoverCard={
                      <ProjectHoverCard
                        project={p}
                        boardThreadId={boardThread?.id}
                      />
                    }
                    items={[
                      ...(boardThread
                        ? [
                            {
                              label: "Mention in thread",
                              icon: <AtSign size={14} />,
                              onClick: () => mentionThread(boardThread.id),
                            },
                            { type: "divider" as const },
                          ]
                        : []),
                      {
                        label: "Remove project",
                        icon: <FolderMinus size={14} />,
                        variant: "destructive",
                        onClick: () => setPendingRemove(p),
                      },
                    ]}
                  >
                    {({ actions }) => (
                      <BoardRow
                        project={p}
                        threadId={boardThread?.id}
                        isSelected={
                          !!boardThread && boardThread.id === activeThreadId
                        }
                        onClick={() => void openProjectBoard(p.path)}
                        actions={actions}
                      />
                    )}
                  </RevealRow>
                );
              }
              return (
                <ProjectGroup
                  key={p.path}
                  project={p}
                  isCollapsed={collapsedProjects.includes(p.path)}
                  onCollapsedChange={(collapsed) =>
                    setProjectCollapsed(p.path, collapsed)
                  }
                  onRemove={() => setPendingRemove(p)}
                  isRail={collapse.isCollapsed}
                  boardThreadId={boardThread?.id}
                  isBoardSelected={
                    !!boardThread && boardThread.id === activeThreadId
                  }
                  onOpenBoard={() => void openProjectBoard(p.path)}
                  onMention={mentionThread}
                >
                  <VStack gap={1} xstyle={styles.nested}>
                    {collapse.isCollapsed && (
                      <BoardRow
                        threadId={boardThread?.id}
                        isSelected={
                          !!boardThread && boardThread.id === activeThreadId
                        }
                        onClick={() => void openProjectBoard(p.path)}
                      />
                    )}
                    {threadsFor(p.path).map(threadRow)}
                  </VStack>
                </ProjectGroup>
              );
            })}
            {!collapse.isCollapsed && moreCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                label={
                  moreExpanded ? "Show less" : `More projects (${moreCount})`
                }
                onClick={() => setMoreExpanded((v) => !v)}
                xstyle={styles.showMore}
              />
            )}
          </ScrollList>
        </SideNavSection>
        {isFlat && (
          <>
            <Divider />
            <SideNavSection
              title="Threads"
              xstyle={!collapse.isCollapsed && styles.fillSection}
            >
              <ScrollList isActive={!collapse.isCollapsed}>
                {flatThreads.length === 0 && !collapse.isCollapsed && (
                  <Text
                    type="supporting"
                    color="secondary"
                    xstyle={styles.emptyNote}
                  >
                    No threads yet
                  </Text>
                )}
                {collapse.isCollapsed ? (
                  // On the icon rail the threads are one icon with a flyout, the
                  // way a project's folder is when they're grouped.
                  <SideNavItem
                    label="Threads"
                    icon={MessagesSquare}
                    collapsible={false}
                  >
                    <VStack gap={1} xstyle={styles.nested}>
                      {flatThreads.map(threadRow)}
                    </VStack>
                  </SideNavItem>
                ) : (
                  <VStack gap={1} xstyle={styles.nested}>
                    {flatThreads.map(threadRow)}
                  </VStack>
                )}
              </ScrollList>
            </SideNavSection>
          </>
        )}
      </VStack>
      <DeleteThreadDialog
        thread={pendingDelete}
        onCancel={() => setPendingDelete(null)}
        onConfirm={deleteThread}
      />
      <RemoveProjectDialog
        project={pendingRemove}
        onClose={() => setPendingRemove(null)}
      />
      {finishDialog}
    </SideNav>
  );
}
