import { type ThreadMentionToken, uiBlocksToText } from "@ai-leash/core/text";
import {
  type ActivityItem,
  groupActivity,
  groupEntries,
  hasTurnActivity,
  modelName,
  type PanelEntry,
  placeMessageInOpenWork,
  type RenderItem,
  type Row,
  toRows,
  turnFigures,
  turnReportPlacement,
  visibleFinalChunks,
} from "@ai-leash/core/transcript";
import type {
  AcpCommandInfo,
  Preferences,
  TurnReport,
} from "@ai-leash/core/types";
import {
  ChatLayoutScrollButton,
  ChatMessage,
  ChatMessageList,
} from "@astryxdesign/core/Chat";
import {
  colorVars,
  radiusVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  rowFocusStyles,
  ThreadMentionTokenContext,
  useCopyToClipboard,
} from "../primitives";
import ActivityGroup from "./ActivityGroup";
import OlderMessagesState from "./OlderMessagesState";
import SystemPromptRow from "./SystemPromptRow";
import ThreadEntry from "./ThreadEntry";
import ThreadMentionTokenChip from "./ThreadMentionTokenChip";
import TranscriptState from "./TranscriptState";
import { ThreadCommandsContext } from "./threadCommandsContext";
import {
  NO_SURFACE,
  type ThreadSurface,
  ThreadSurfaceContext,
} from "./threadSurface";
import { transcriptWidthStyles } from "./transcriptWidth.stylex";
import { type OlderMessages, useOlderMessages } from "./useOlderMessages";
import { type Flag, useAtEnd, useStickToEnd } from "./useStickToEnd";
import { useTranscriptKeys } from "./useTranscriptKeys";
import { useVirtualRows } from "./useVirtualRows";
import WorkingForIndicator from "./WorkingForIndicator";
import WorkSummary from "./WorkSummary";

// Each thread's measured row heights, by row key, kept across switches (and
// for threads not open): reopening one then lays its unrendered rows out
// at their real heights, so the scrollbar is right from the first frame.
// The most recently opened `MAX_CACHED_THREADS` are kept.
const rowHeights = new Map<string, Map<string, number>>();
const MAX_CACHED_THREADS = 50;

function heightsFor(cacheKey: string | undefined): Map<string, number> {
  if (cacheKey === undefined) return new Map();
  let heights = rowHeights.get(cacheKey);
  if (heights) {
    rowHeights.delete(cacheKey);
  } else {
    heights = new Map();
    if (rowHeights.size >= MAX_CACHED_THREADS) {
      const oldest = rowHeights.keys().next().value;
      if (oldest !== undefined) rowHeights.delete(oldest);
    }
  }
  rowHeights.set(cacheKey, heights);
  return heights;
}

// The list's gap between rows, per density, read from the rendered list
// (it's a theme token) the first time one is shown; a guess until then.
const listGaps: Partial<Record<"compact" | "balanced", number>> = {};
const GAP_GUESS = 16;

// One rendered line of prose, and roughly how many characters fit on one,
// for estimating rows not yet seen. Only a starting point: a row is measured
// the first time it's rendered, and the view is kept in place as it is.
const LINE = 24;
const CHARS_PER_LINE = 90;
// A one-line row: a folded turn's summary, a tool call, a notice.
const COMPACT_ROW = 40;
// A message's chrome around its text: padding, its footer.
const MESSAGE_CHROME = 48;

function textHeight(text: string): number {
  return LINE * Math.max(1, Math.ceil(text.length / CHARS_PER_LINE));
}

function estimateItem(item: RenderItem, entries: PanelEntry[]): number {
  if (item.kind !== "single") return COMPACT_ROW;
  const entry = entries[item.index];
  return entry?.kind === "text"
    ? MESSAGE_CHROME + textHeight(entry.content)
    : COMPACT_ROW;
}

// What the transcript's virtual rows are: its leading line and system
// prompt, a `Row` each, and the running turn's "Working for" line when it
// starts a message of its own.
type Slot =
  | { kind: "leading"; key: string }
  | { kind: "prompt"; key: string }
  | { kind: "row"; key: string; row: Row; r: number }
  | { kind: "working"; key: string };

function estimateSlot(slot: Slot, entries: PanelEntry[]): number {
  switch (slot.kind) {
    case "leading":
    case "prompt":
    case "working":
      return COMPACT_ROW;
    case "row": {
      const { row } = slot;
      if (row.kind === "system") return COMPACT_ROW;
      if (row.kind !== "assistant") return estimateItem(row.item, entries);
      let height = 0;
      for (const item of row.items) height += estimateItem(item, entries);
      return height;
    }
  }
}

const styles = stylex.create({
  root: {
    position: "relative",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
  },
  // A plain, always-scrolling viewport, as `ThreadLayout`'s own is — not
  // Astryx's `ScrollableArea`, which only becomes a scroll container once
  // it has measured its content in a later frame. Until then a write to
  // `scrollTop` is ignored, so a thread that mounts (or whose history
  // arrives) with more than a screenful would open at its first message,
  // and `useStickToEnd` gets no resize to try again on.
  viewport: {
    height: "100%",
    minHeight: 0,
    overflowY: "auto",
    overflowX: "hidden",
    overscrollBehavior: "contain",
    // Rows above the view changing height keep its place through the
    // virtualizer (`useVirtualRows`); the browser's own scroll anchoring
    // (Chromium's; WebKit has none) would adjust for it a second time.
    overflowAnchor: "none",
    contain: "content",
  },
  column: {
    width: "100%",
    minHeight: "100%",
    // A flex item of the viewport: without this it would shrink to the
    // viewport's height and overflow it, so its box (which
    // `useStickToEnd`'s ResizeObserver watches) would never grow.
    flexShrink: 0,
    marginInline: "auto",
    // The app's chrome is unselectable (`index.css`); a transcript is
    // something you copy from.
    userSelect: "text",
  },
  // A fade at the top edge (under the tab strip) while there's more
  // transcript scrolled away above: the surface colour to transparent, the
  // same colour the composer's fade uses at the bottom.
  topFade: {
    position: "absolute",
    insetBlockStart: 0,
    insetInline: 0,
    height: spacingVars["--spacing-8"],
    zIndex: 1,
    pointerEvents: "none",
    backgroundImage: `linear-gradient(to bottom, ${colorVars["--color-background-surface"]}, transparent)`,
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: "150ms",
  },
  topFadeShown: { opacity: 1 },
  // Room at the bottom for whatever floats over it: the composer's height,
  // `COMPOSER_INSET_VAR` in `composerInset.ts`, spelled out because StyleX
  // only resolves values written in this file. None without a composer.
  inset: { paddingBlockEnd: "var(--al-composer-inset, 0)" },
  // Astryx's own scroll-to-bottom pill (`ThreadLayout`'s): a full-width row
  // that centres it and keeps its --spacing-3 gap above whatever floats
  // over the bottom (the composer), stacked above the composer's fade.
  latest: {
    position: "absolute",
    insetInline: 0,
    zIndex: 1,
    pointerEvents: "none",
  },
  latestAt: { bottom: "var(--al-composer-inset, 0)" },
  // A focused message's ring (`rowFocusStyles`) follows its corners.
  row: { borderRadius: radiusVars["--radius-container"] },
});

// The default `onRetry`/`onReloadHistory`: one function, not a new closure
// per render, so the `memo`'d rows don't re-render for it.
function noop() {}

// Keyed on an item's first index, which stays stable as long as `entries`
// only ever grows (it does): at its end, or also at its start by as many as
// `older.count` says, which every key leaves out.
function workStart(item: Exclude<RenderItem, { kind: "single" }>): number {
  return (item.kind === "work" ? item.start : undefined) ?? item.indices[0];
}

// A turn's figures on its "Worked for" row, when it has no closing reply:
// the model that replied by name, then the rest.
function workFigures(report: TurnReport | undefined): string[] {
  const model = modelName(report?.model);
  return [...(model ? [model] : []), ...turnFigures(report)];
}

function itemKey(item: RenderItem, olderCount: number): string {
  if (item.kind === "single") return String(item.index - olderCount);
  return `${item.kind}-${workStart(item) - olderCount}`;
}

// Whether the viewport is scrolled away from its top (drives the top fade).
// One passive scroll listener; state only changes when the answer flips.
function useScrolledFromTop(viewportRef: RefObject<HTMLElement | null>) {
  const [isScrolled, setIsScrolled] = useState(false);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const update = () => setIsScrolled(viewport.scrollTop > 0);
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    return () => viewport.removeEventListener("scroll", update);
  }, [viewportRef]);
  return isScrolled;
}

// Astryx's scroll-to-bottom pill, shown while the view is away from the end.
// Its own component so that crossing the end's threshold while scrolling
// re-renders just this, not the transcript.
function LatestButton({
  atEnd,
  onClick,
}: {
  atEnd: Flag;
  onClick: () => void;
}) {
  const isAtEnd = useAtEnd(atEnd);
  return (
    <ChatLayoutScrollButton
      isVisible={!isAtEnd}
      onClick={onClick}
      xstyle={[styles.latest, styles.latestAt]}
    />
  );
}

// Sending a message always jumps to the bottom and resumes following, even if
// the transcript was scrolled up.
function useStickOnUserMessage(
  entries: PanelEntry[],
  olderCount: number,
  stick: () => void,
) {
  const userMessages = entries.filter(
    (e, i) => i >= olderCount && e.kind === "text" && e.role === "user",
  ).length;
  const previous = useRef<number | null>(null);
  useEffect(() => {
    if (previous.current !== null && userMessages > previous.current) {
      stick();
    }
    previous.current = userMessages;
  }, [userMessages, stick]);
}

// `ThreadMentionTokenContext`'s renderer for the transcript's agent-written text.
function renderThreadMentionToken(
  link: ThreadMentionToken,
  fallback: ReactNode,
) {
  return <ThreadMentionTokenChip handle={link.handle} fallback={fallback} />;
}

export interface ThreadTranscriptProps {
  /**
   * A narrow column (a side thread's, the board's): the transcript uses the
   * whole width at compact density instead of the centred column.
   */
  isCompact?: boolean;
  /**
   * Whose transcript this is (a thread id), to remember its rows' heights
   * across switches. Without one they're measured afresh each mount.
   */
  cacheKey?: string;
  entries: PanelEntry[];
  // Top-level-thread-only (the system prompt line) — optional so a
  // caller with no such concept (a sub-agent's transcript) needn't pass it.
  systemPrompt?: string | null;
  // A line at the very top of the transcript, where a top-level
  // thread's system prompt goes (a side thread's "Side thread for …").
  leading?: ReactNode;
  // What an empty transcript shows instead of the default "No messages yet"
  // (a side thread's own).
  emptyState?: ReactNode;
  // False while a saved transcript is still loading, so an empty `entries`
  // shows skeletons rather than flashing the empty state. Defaults to `true`.
  historyLoaded?: boolean;
  // Why the saved transcript couldn't be loaded, with a way to try again.
  historyError?: string | null;
  onReloadHistory?: () => void;
  // For a transcript that comes a page at a time: the pages before these.
  older?: OlderMessages;
  sending: boolean;
  // Each finished turn's "Worked for" seconds, by entry index
  // (`useTurnDurations`, which also times the ones that finish while it's on
  // screen). Left out, the times saved on the entries themselves.
  turnDurations?: Record<number, number>;
  // When the running turn started (epoch ms). Left out, the time of the
  // message that opened it; null leaves the "Working for" line untimed.
  replyStartedAt?: number | null;
  onRetry?: () => void;
  // Whether the last reply's footer may show a Retry button — see
  // `ThreadEntry`'s doc comment on the same prop. Defaults to `true`.
  allowRetry?: boolean;
  // The user's preferences for a transcript's column and for folding each
  // finished turn's work.
  width?: Preferences["transcriptWidth"];
  collapseFinishedTurns?: boolean;
  // Opens the last finished turn's "Worked for" row, or folds it, whenever
  // this changes (the web demo's script). Left out, only the reader does.
  isLastWorkOpen?: boolean;
  // The same for the handoff note on the last agent switch.
  isLastHandoffOpen?: boolean;
  // The app around it: the threads and sub-agents its rows name and what
  // opening them does. Keep it stable: a new one re-renders those rows.
  surface?: ThreadSurface;
  // The thread's slash commands, so a sent message that ran one shows it
  // highlighted. None highlights nothing. Keep it stable too.
  commands?: readonly AcpCommandInfo[];
}

// The times saved on the entries (`durationSeconds`), by index.
function savedDurations(entries: PanelEntry[]): Record<number, number> {
  const found: Record<number, number> = {};
  entries.forEach((e, i) => {
    if (
      (e.kind === "text" || e.kind === "turn_start") &&
      e.durationSeconds != null
    ) {
      found[i] = e.durationSeconds;
    }
  });
  return found;
}

// When the last turn was opened, by a user message or by the agent itself.
function turnOpenedAt(entries: PanelEntry[]): number | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === "turn_start" || (e.kind === "text" && e.role === "user")) {
      return e.time;
    }
  }
  return null;
}

const NO_COMMANDS: readonly AcpCommandInfo[] = [];

// Renders a thread's whole `entries` array inside the message
// scroller as Astryx's ai-thread parts: `ChatMessageList` in a centred
// column, the system prompt up top (`SystemPromptRow`), each entry via
// `ThreadEntry.tsx` (runs of thinking/tool activity grouped by
// `ActivityGroup`, a finished turn's work folded behind `WorkSummary`), the
// "Working for…" line, and the empty / loading / error states
// (`TranscriptState`). The notices (provider error, failed restore, history
// not shared) aren't here: they're `TranscriptNotices`, in the banner stack
// above the composer. Owns the copy feedback; the expand/collapse state of
// each row lives in its `ChatToolCalls` / `SystemNotice`. The transcript is
// one tab stop: ↑↓ between messages, → into a message's own controls
// (`useTranscriptKeys`).
//
// Everything it shows comes from its props: a `ThreadState`'s `entries`,
// `historyLoaded` and the rest, live or from the demo player.
export default function ThreadTranscript({
  entries,
  systemPrompt = null,
  leading = null,
  emptyState = null,
  historyLoaded = true,
  historyError = null,
  onReloadHistory = noop,
  older,
  sending,
  turnDurations: givenDurations,
  replyStartedAt: givenStart,
  onRetry = noop,
  allowRetry = true,
  isCompact = false,
  cacheKey,
  width: transcriptWidth = "md",
  collapseFinishedTurns = true,
  isLastWorkOpen,
  isLastHandoffOpen,
  surface = NO_SURFACE,
  commands = NO_COMMANDS,
}: ThreadTranscriptProps) {
  const turnDurations = useMemo(
    () => givenDurations ?? savedDurations(entries),
    [givenDurations, entries],
  );
  const replyStartedAt =
    givenStart === undefined ? turnOpenedAt(entries) : givenStart;
  const { copy, copiedKey: copiedIndex } = useCopyToClipboard<number>();
  // Stable callbacks for the `memo`'d rows (`ThreadEntry`): a new
  // closure per render would re-render every row on every streamed chunk.
  // `onRetry` is read through a ref so the caller needn't keep it stable.
  const copyRef = useRef(copy);
  const retryRef = useRef(onRetry);
  useEffect(() => {
    copyRef.current = copy;
    retryRef.current = onRetry;
  });
  const copyEntry = useCallback(
    // A ```ui block copies as its readable text (tables as Markdown tables,
    // stats as lines, …), not its JSON.
    (text: string, index: number) =>
      copyRef.current(uiBlocksToText(text), index),
    [],
  );
  const retry = useCallback(() => retryRef.current(), []);
  // Following the end — including the initial jump there — and whether to
  // offer the scroll-to-bottom button are `useStickToEnd`'s.
  const { viewportRef, contentRef, stick, isStuck, atEnd } = useStickToEnd();
  useOlderMessages(viewportRef, isStuck, older);
  const olderCount = older?.count ?? 0;
  const isScrolledFromTop = useScrolledFromTop(viewportRef);

  // The folds open now, by their first index (less `olderCount`): the running
  // turn's takes its latest message in while it is.
  const [openWorks, setOpenWorks] = useState<ReadonlySet<number>>(new Set());
  const noteWorkOpen = useCallback((firstIndex: number, isOpen: boolean) => {
    setOpenWorks((prev) => {
      const next = new Set(prev);
      if (isOpen) next.add(firstIndex);
      else next.delete(firstIndex);
      return next;
    });
  }, []);
  const items = useMemo(
    () =>
      placeMessageInOpenWork(
        entries,
        groupEntries(entries, sending, collapseFinishedTurns),
        new Set([...openWorks].map((key) => key + olderCount)),
      ),
    [entries, sending, collapseFinishedTurns, openWorks, olderCount],
  );
  const finalChunks = useMemo(
    () => visibleFinalChunks(entries, sending),
    [entries, sending],
  );
  // Each finished turn's figures: in its closing reply's footer, else on
  // its "Worked for" row.
  const reports = useMemo(
    () => turnReportPlacement(entries, finalChunks, items),
    [entries, finalChunks, items],
  );
  // Replies whose turn time is already shown on their `WorkSummary` row, so
  // the footer doesn't repeat it.
  const summarizedReplies = new Set(
    items.flatMap((item) =>
      item.kind === "work" && item.replyIndex !== null ? [item.replyIndex] : [],
    ),
  );

  const lastWork = items
    .filter((item) => item.kind === "work" && !item.isRunning)
    .pop();

  const lastSwitch =
    isLastHandoffOpen === undefined
      ? undefined
      : entries.filter((e) => e.kind === "agent_switch").pop();

  function renderEntry(i: number) {
    const entry = entries[i];
    const showFooter =
      entry.kind === "text" && (entry.role === "user" || finalChunks.has(i));
    return (
      <ThreadEntry
        key={i - olderCount}
        entry={entry}
        index={i - olderCount}
        isLast={i === entries.length - 1}
        sending={sending}
        copied={copiedIndex === i - olderCount}
        onCopy={copyEntry}
        onRetry={retry}
        turnDuration={summarizedReplies.has(i) ? undefined : turnDurations[i]}
        workedFor={turnDurations[i]}
        report={reports.footers.get(i)}
        showFooter={showFooter}
        allowRetry={allowRetry}
        isHandoffOpen={entry === lastSwitch ? isLastHandoffOpen : undefined}
      />
    );
  }

  function renderActivity(item: ActivityItem): ReactNode {
    return item.kind === "activitygroup" ? (
      <ActivityGroup
        // One group however the steps in it come and go, so an opened one
        // stays open while others finish.
        key={
          item.live !== undefined
            ? `live-${item.live}`
            : itemKey(item, olderCount)
        }
        isLive={item.live !== undefined}
        steps={item.indices.map((i) => entries[i])}
        indices={item.indices.map((i) => i - olderCount)}
        endsTranscript={
          item.indices[item.indices.length - 1] === entries.length - 1
        }
      />
    ) : (
      renderEntry(item.index)
    );
  }

  function renderItem(item: RenderItem): ReactNode {
    if (item.kind !== "work") return renderActivity(item);
    return (
      <WorkSummary
        key={itemKey(item, olderCount)}
        steps={item.indices.map((i) => entries[i])}
        firstIndex={workStart(item) - olderCount}
        isRunning={item.isRunning}
        onOpenChange={noteWorkOpen}
        isOpen={item === lastWork ? isLastWorkOpen : undefined}
        turnDuration={
          item.replyIndex !== null
            ? turnDurations[item.replyIndex]
            : turnDurations[reports.works.get(item.indices[0])?.opener ?? -1]
        }
        figures={workFigures(reports.works.get(item.indices[0])?.report)}
      >
        {groupActivity(entries, item.indices).map(renderActivity)}
      </WorkSummary>
    );
  }

  const rows = useMemo(() => toRows(entries, items), [entries, items]);
  useStickOnUserMessage(entries, olderCount, stick);
  const working = sending ? (
    <WorkingForIndicator
      hasActivity={hasTurnActivity(entries)}
      replyStartedAt={replyStartedAt}
    />
  ) : null;
  // The running turn's line goes at the end of its assistant message, or
  // starts one if the agent hasn't produced anything yet.
  const workingInLastRow = rows[rows.length - 1]?.kind === "assistant";

  const slots = useMemo(() => {
    const list: Slot[] = [];
    if (leading) list.push({ kind: "leading", key: "leading" });
    if (systemPrompt) list.push({ kind: "prompt", key: "prompt" });
    rows.forEach((row, r) => {
      const key = String(Number(row.key) - olderCount);
      list.push({ kind: "row", key, row, r });
    });
    if (sending && !workingInLastRow) {
      list.push({ kind: "working", key: "working" });
    }
    return list;
  }, [leading, systemPrompt, rows, olderCount, sending, workingInLastRow]);

  const density = isCompact ? "compact" : "balanced";
  // Row heights measured at one width aren't valid at another.
  const widthKey = isCompact ? "compact" : transcriptWidth;
  const [gap, setGap] = useState(() => listGaps[density] ?? GAP_GUESS);
  const [heights] = useState(() => heightsFor(cacheKey));
  const {
    items: shown,
    before,
    after,
    measureRow,
    scrollToIndex,
    indexAtOffset,
    startOf,
  } = useVirtualRows(viewportRef, {
    count: slots.length,
    getItemKey: (i) => `${widthKey}:${slots[i].key}`,
    estimateSize: (i) =>
      heights.get(`${widthKey}:${slots[i].key}`) ??
      estimateSlot(slots[i], entries),
    gap,
    growsAtStart: older !== undefined,
    onMeasured: (key, size) => heights.set(key, size),
  });
  const slotKeys = useMemo(() => slots.map((slot) => slot.key), [slots]);
  const { rootProps, rowProps } = useTranscriptKeys({
    keys: slotKeys,
    viewportRef,
    scrollToIndex,
    indexAtOffset,
    startOf,
  });
  const rowStyle = [rowFocusStyles.ring, styles.row];

  // The list's real gap, once it's on screen (see `listGaps`).
  useLayoutEffect(() => {
    const list = contentRef.current?.querySelector('[role="log"] > *');
    if (!list) return;
    const measured = Number.parseFloat(getComputedStyle(list).rowGap);
    if (Number.isNaN(measured)) return;
    listGaps[density] = measured;
    if (measured !== gap) setGap(measured);
  });

  function renderSlot(slot: Slot, index: number): ReactNode {
    switch (slot.kind) {
      case "leading":
        return (
          <VStack
            key={slot.key}
            data-index={index}
            ref={measureRow}
            {...rowProps(slot.key)}
            xstyle={rowStyle}
          >
            {leading}
          </VStack>
        );
      case "prompt":
        return (
          <VStack
            key={slot.key}
            data-index={index}
            ref={measureRow}
            {...rowProps(slot.key)}
            xstyle={rowStyle}
          >
            {systemPrompt && <SystemPromptRow systemPrompt={systemPrompt} />}
          </VStack>
        );
      case "working":
        return (
          <ChatMessage
            key={slot.key}
            sender="assistant"
            data-index={index}
            ref={measureRow}
            {...rowProps(slot.key)}
            xstyle={rowStyle}
          >
            {working}
          </ChatMessage>
        );
      case "row": {
        const { row, r } = slot;
        const sender =
          row.kind === "assistant"
            ? "assistant"
            : row.kind === "system"
              ? "system"
              : "user";
        return (
          <ChatMessage
            key={slot.key}
            sender={sender}
            data-index={index}
            ref={measureRow}
            {...rowProps(slot.key)}
            xstyle={rowStyle}
          >
            {row.kind === "assistant" ? (
              // One gap between all the parts of a turn: its folded steps, its
              // replies, its tool rows and "Working for" (`turnInset.row`).
              <VStack gap={2} align="start" width="100%">
                {row.items.map(renderItem)}
                {workingInLastRow && r === rows.length - 1 && working}
              </VStack>
            ) : (
              renderItem(row.item)
            )}
          </ChatMessage>
        );
      }
    }
  }

  // The empty and error states centre in the list (its `emptyState`); the
  // loading skeleton is rendered as content instead, so the list's bottom
  // alignment puts it where the latest messages are about to appear.
  let state: ReactNode = null;
  let loading: ReactNode = null;
  if (entries.length === 0) {
    if (historyError) {
      state = (
        <TranscriptState
          state="error"
          error={historyError}
          onRetry={onReloadHistory}
        />
      );
    } else if (!historyLoaded) {
      loading = <TranscriptState state="loading" />;
    } else if (!sending) {
      state = emptyState ?? <TranscriptState state="empty" />;
    }
  }

  // Agent-written text names threads as `@thread:<handle>`; each one this can
  // resolve is drawn as its chip (a user's own message opts out: its
  // mentions are the ones its trailer lists).
  return (
    <ThreadSurfaceContext.Provider value={surface}>
      <ThreadCommandsContext.Provider value={commands}>
        <ThreadMentionTokenContext.Provider value={renderThreadMentionToken}>
          <VStack {...rootProps} xstyle={styles.root}>
            <VStack
              aria-hidden
              xstyle={[
                styles.topFade,
                isScrolledFromTop && styles.topFadeShown,
              ]}
            />
            {older && <OlderMessagesState older={older} />}
            <VStack
              ref={viewportRef}
              role="group"
              aria-label="Transcript"
              xstyle={styles.viewport}
            >
              <VStack
                ref={contentRef}
                xstyle={[
                  styles.column,
                  transcriptWidthStyles[isCompact ? "full" : transcriptWidth],
                  styles.inset,
                ]}
              >
                <ChatMessageList
                  // Balanced, `ChatMessageList`'s default and what the ai-thread
                  // template uses: `ChatLayout`'s "spacious" sizes the
                  // column, not the messages, whose spacious bubbles pad 16/20.
                  density={isCompact ? "compact" : "balanced"}
                  // Turns stay further apart than a turn's own parts
                  // (compact's own gap is no wider than theirs).
                  gap={4}
                  isStreaming={sending}
                  emptyState={state}
                >
                  {/* One child expression: `ChatMessageList` shows `emptyState`
                  only when its children are nullish, not an array of nulls. */}
                  {loading ??
                    (state === null ? (
                      <>
                        {before > 0 && <VStack aria-hidden height={before} />}
                        {shown.map((item) =>
                          renderSlot(slots[item.index], item.index),
                        )}
                        {after > 0 && <VStack aria-hidden height={after} />}
                      </>
                    ) : null)}
                </ChatMessageList>
              </VStack>
            </VStack>
            <LatestButton atEnd={atEnd} onClick={stick} />
          </VStack>
        </ThreadMentionTokenContext.Provider>
      </ThreadCommandsContext.Provider>
    </ThreadSurfaceContext.Provider>
  );
}
