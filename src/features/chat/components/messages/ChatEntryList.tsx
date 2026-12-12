import {
  ChatLayoutScrollButton,
  ChatMessage,
  ChatMessageList,
} from "@astryxdesign/core/Chat";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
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
import { usePreference } from "@/data/preferences";
import { type Flag, useAtEnd, useStickToEnd } from "@/hooks/useStickToEnd";
import { uiBlocksToText } from "@/lib/uiSpec";
import { useCopyToClipboard } from "@/lib/useCopyToClipboard";
import {
  type ActivityItem,
  groupActivity,
  groupEntries,
  hasTurnActivity,
  type RenderItem,
  type Row,
  toRows,
  visibleFinalChunks,
} from "../../entryGrouping";
import type { PanelEntry } from "../../hooks/useChatStream";
import ActivityGroup from "./ActivityGroup";
import ChatEntryRenderer from "./ChatEntryRenderer";
import SystemPromptRow from "./SystemPromptRow";
import TranscriptState from "./TranscriptState";
import WorkingForIndicator from "./WorkingForIndicator";
import WorkSummary from "./WorkSummary";

// The transcript column's width: `ChatLayout`'s at `density="spacious"`,
// the ai-chat template's layout density.
// The messages themselves stay at `ChatMessageList`'s balanced density.
const COLUMN_WIDTH = 800;

// How many rows (a user message, an agent turn, …) of a transcript are
// mounted at first; scrolling near the top mounts this many more at a time.
// A long chat (thousands of messages) would otherwise lay out and parse the
// Markdown of every one of them when it opens and on every streamed chunk.
const PAGE_ROWS = 40;
// How close (in viewport heights) to the top of what's mounted the view has
// to be before older rows are mounted above it.
const REVEAL_MARGIN = 1;

const styles = stylex.create({
  root: {
    position: "relative",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
  },
  // A plain, always-scrolling viewport, as `ChatLayout`'s own is — not
  // Astryx's `ScrollableArea`, which only becomes a scroll container once
  // it has measured its content in a later frame. Until then a write to
  // `scrollTop` is ignored, so a chat that mounts (or whose history
  // arrives) with more than a screenful would open at its first message,
  // and `useStickToEnd` gets no resize to try again on.
  viewport: {
    height: "100%",
    minHeight: 0,
    overflowY: "auto",
    overflowX: "hidden",
    overscrollBehavior: "contain",
    // Mounting older rows above the view keeps its place by hand
    // (`ChatEntryList`); the browser's own scroll anchoring (Chromium's;
    // WebKit has none) would adjust for it a second time.
    overflowAnchor: "none",
    contain: "content",
  },
  column: {
    width: "100%",
    maxWidth: COLUMN_WIDTH,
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
  columnWide: {
    maxWidth: "none",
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
  // only resolves values written in this file. None outside a `ChatPanel`.
  inset: { paddingBlockEnd: "var(--al-composer-inset, 0)" },
  // Astryx's own scroll-to-bottom pill (`ChatLayout`'s): a full-width row
  // that centres it and keeps its --spacing-3 gap above whatever floats
  // over the bottom (the composer), stacked above the composer's fade.
  latest: {
    position: "absolute",
    insetInline: 0,
    zIndex: 1,
    pointerEvents: "none",
  },
  latestAt: { bottom: "var(--al-composer-inset, 0)" },
});

// The default `onRetry`/`onReloadHistory`: one function, not a new closure
// per render, so the `memo`'d rows don't re-render for it.
function noop() {}

// Keyed on an item's first index, which stays stable as long as `entries`
// only ever grows (it does).
function itemKey(item: RenderItem): string {
  if (item.kind === "single") return String(item.index);
  return `${item.kind}-${item.indices[0]}`;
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

// Which of `rows` are mounted: from `start` to the end. Only the last
// `PAGE_ROWS` at first; scrolling to within `REVEAL_MARGIN` screens of the
// top mounts another page above, keeping the view where it was. While the
// view follows the end, what's mounted is trimmed back to the last page as
// new rows arrive. The first mounted row is remembered by its key (its first
// entry's index, stable as `entries` only grows), not by a count from the
// end, so new rows arriving while you read further up don't unmount the
// rows above you and shift the view.
function useRowWindow(
  rows: Row[],
  viewportRef: RefObject<HTMLElement | null>,
  isStuck: () => boolean,
) {
  const [firstKey, setFirstKey] = useState<number | null>(null);
  let start =
    firstKey === null ? -1 : rows.findIndex((r) => Number(r.key) >= firstKey);
  if (start === -1) start = Math.max(0, rows.length - PAGE_ROWS);
  const startKey = rows.length > 0 ? Number(rows[start].key) : null;
  const trimKey =
    rows.length - start > 2 * PAGE_ROWS
      ? Number(rows[rows.length - PAGE_ROWS].key)
      : null;
  const olderKey =
    start > 0 ? Number(rows[Math.max(0, start - PAGE_ROWS)].key) : null;

  // Pin the window's start once there's something to show, and trim it
  // while following the end.
  useEffect(() => {
    const viewport = viewportRef.current;
    const overflows =
      !!viewport && viewport.scrollHeight > 2 * viewport.clientHeight;
    if (trimKey !== null && overflows && isStuck()) setFirstKey(trimKey);
    else if (firstKey === null && startKey !== null) setFirstKey(startKey);
  }, [trimKey, startKey, firstKey, isStuck, viewportRef]);

  // Where the view was when older rows were asked for, to restore it once
  // they're laid out above it.
  const pending = useRef<{ top: number; height: number } | null>(null);
  const olderKeyRef = useRef(olderKey);
  const revealOlder = useCallback(() => {
    const viewport = viewportRef.current;
    const key = olderKeyRef.current;
    if (!viewport || key === null || pending.current) return;
    if (viewport.scrollTop > viewport.clientHeight * REVEAL_MARGIN) return;
    pending.current = {
      top: viewport.scrollTop,
      height: viewport.scrollHeight,
    };
    setFirstKey(key);
  }, [viewportRef]);

  useLayoutEffect(() => {
    olderKeyRef.current = olderKey;
    const viewport = viewportRef.current;
    const was = pending.current;
    if (viewport && was) {
      pending.current = null;
      viewport.scrollTop = was.top + (viewport.scrollHeight - was.height);
    }
    // Too little mounted to scroll at all: there'd be no scroll to reveal
    // more on, so keep going until there is (or nothing's left).
    if (viewport && viewport.scrollHeight <= viewport.clientHeight) {
      revealOlder();
    }
  }, [olderKey, viewportRef, revealOlder]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.addEventListener("scroll", revealOlder, { passive: true });
    return () => viewport.removeEventListener("scroll", revealOlder);
  }, [viewportRef, revealOlder]);

  return start;
}

// Sending a message always jumps to the bottom and resumes following, even if
// the transcript was scrolled up.
function useStickOnUserMessage(entries: PanelEntry[], stick: () => void) {
  const userMessages = entries.filter(
    (e) => e.kind === "text" && e.role === "user",
  ).length;
  const previous = useRef<number | null>(null);
  useEffect(() => {
    if (previous.current !== null && userMessages > previous.current) {
      stick();
    }
    previous.current = userMessages;
  }, [userMessages, stick]);
}

export interface ChatEntryListProps {
  /**
   * A narrow column (`ChatPanel`'s `compact`): the transcript uses the
   * whole width at compact density instead of the centred column.
   */
  isCompact?: boolean;
  entries: PanelEntry[];
  // Top-level-conversation-only (the system prompt line) — optional so a
  // caller with no such concept (`SubAgentChatTab.tsx`) needn't pass it.
  systemPrompt?: string | null;
  // A line at the very top of the transcript, where a top-level
  // conversation's system prompt goes (`SubAgentChatTab`'s status line).
  leading?: ReactNode;
  // What an empty transcript shows instead of the default "No messages yet"
  // (a side chat's own, `SideChatTab`).
  emptyState?: ReactNode;
  // False while a saved transcript is still loading, so an empty `entries`
  // shows skeletons rather than flashing the empty state. Defaults to `true`.
  historyLoaded?: boolean;
  // Why the saved transcript couldn't be loaded, with a way to try again.
  historyError?: string | null;
  onReloadHistory?: () => void;
  sending: boolean;
  turnDurations: Record<number, number>;
  replyStartedAt: number | null;
  onRetry?: () => void;
  // Whether the last reply's footer may show a Retry button — see
  // `ChatEntryRenderer`'s doc comment on the same prop. Defaults to `true`;
  // `ChatPanel` passes its backend's `caps.retry`.
  allowRetry?: boolean;
}

// Renders a conversation's whole `entries` array inside the message
// scroller as Astryx's ai-chat parts: `ChatMessageList` in a centred
// column, the system prompt up top (`SystemPromptRow`), each entry via
// `ChatEntryRenderer.tsx` (runs of thinking/tool activity grouped by
// `ActivityGroup`, a finished turn's work folded behind `WorkSummary`), the
// "Working for…" line, and the empty / loading / error states
// (`TranscriptState`). The notices (provider error, failed restore, history
// not shared) aren't here: they're `TranscriptNotices`, in the banner stack
// above the composer. Owns the copy feedback; the expand/collapse state of
// each row lives in its `ChatToolCalls` / `SystemNotice`.
export default function ChatEntryList({
  entries,
  systemPrompt = null,
  leading = null,
  emptyState = null,
  historyLoaded = true,
  historyError = null,
  onReloadHistory = noop,
  sending,
  turnDurations,
  replyStartedAt,
  onRetry = noop,
  allowRetry = true,
  isCompact = false,
}: ChatEntryListProps) {
  const collapseFinishedTurns = usePreference("collapseFinishedTurns");
  const { copy, copiedKey: copiedIndex } = useCopyToClipboard<number>();
  // Stable callbacks for the `memo`'d rows (`ChatEntryRenderer`): a new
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
  const isScrolledFromTop = useScrolledFromTop(viewportRef);
  useStickOnUserMessage(entries, stick);

  const items = useMemo(
    () => groupEntries(entries, sending, collapseFinishedTurns),
    [entries, sending, collapseFinishedTurns],
  );
  const finalChunks = useMemo(
    () => visibleFinalChunks(entries, sending),
    [entries, sending],
  );
  // Replies whose turn time is already shown on their `WorkSummary` row, so
  // the footer doesn't repeat it.
  const summarizedReplies = new Set(
    items.flatMap((item) =>
      item.kind === "work" && item.replyIndex !== null ? [item.replyIndex] : [],
    ),
  );

  function renderEntry(i: number) {
    const entry = entries[i];
    const showFooter =
      entry.kind === "text" && (entry.role === "user" || finalChunks.has(i));
    return (
      <ChatEntryRenderer
        key={i}
        entry={entry}
        index={i}
        isLast={i === entries.length - 1}
        sending={sending}
        copied={copiedIndex === i}
        onCopy={copyEntry}
        onRetry={retry}
        turnDuration={summarizedReplies.has(i) ? undefined : turnDurations[i]}
        showFooter={showFooter}
        allowRetry={allowRetry}
      />
    );
  }

  function renderActivity(item: ActivityItem): ReactNode {
    return item.kind === "activitygroup" ? (
      <ActivityGroup
        key={itemKey(item)}
        steps={item.indices.map((i) => entries[i])}
        indices={item.indices}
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
        key={itemKey(item)}
        steps={item.indices.map((i) => entries[i])}
        firstIndex={item.indices[0]}
        turnDuration={
          item.replyIndex === null ? undefined : turnDurations[item.replyIndex]
        }
      >
        {groupActivity(entries, item.indices).map(renderActivity)}
      </WorkSummary>
    );
  }

  const rows = useMemo(() => toRows(entries, items), [entries, items]);
  const start = useRowWindow(rows, viewportRef, isStuck);
  const working = sending ? (
    <WorkingForIndicator
      hasActivity={hasTurnActivity(entries)}
      replyStartedAt={replyStartedAt}
    />
  ) : null;
  // The running turn's line goes at the end of its assistant message, or
  // starts one if the agent hasn't produced anything yet.
  const workingInLastRow = rows[rows.length - 1]?.kind === "assistant";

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

  return (
    <VStack xstyle={styles.root}>
      <VStack
        aria-hidden
        xstyle={[styles.topFade, isScrolledFromTop && styles.topFadeShown]}
      />
      <VStack
        ref={viewportRef}
        role="group"
        aria-label="Transcript"
        xstyle={styles.viewport}
      >
        <VStack
          ref={contentRef}
          xstyle={[styles.column, isCompact && styles.columnWide, styles.inset]}
        >
          <ChatMessageList
            // Balanced, `ChatMessageList`'s default and what the ai-chat
            // template uses: `ChatLayout`'s "spacious" sizes the
            // column, not the messages, whose spacious bubbles pad 16/20.
            density={isCompact ? "compact" : "balanced"}
            isStreaming={sending}
            emptyState={state}
          >
            {/* One child expression: `ChatMessageList` shows `emptyState`
                only when its children are nullish, not an array of nulls. */}
            {loading ??
              (state === null ? (
                <>
                  {start === 0 && leading}
                  {start === 0 && systemPrompt && (
                    <SystemPromptRow systemPrompt={systemPrompt} />
                  )}
                  {rows.slice(start).map((row, n) => {
                    const r = start + n;
                    if (row.kind === "user" || row.kind === "incoming") {
                      return (
                        <ChatMessage key={row.key} sender="user">
                          {renderItem(row.item)}
                        </ChatMessage>
                      );
                    }
                    if (row.kind === "system") {
                      return (
                        <ChatMessage key={row.key} sender="system">
                          {renderItem(row.item)}
                        </ChatMessage>
                      );
                    }
                    return (
                      <ChatMessage key={row.key} sender="assistant">
                        {row.items.map(renderItem)}
                        {workingInLastRow && r === rows.length - 1 && working}
                      </ChatMessage>
                    );
                  })}
                  {working && !workingInLastRow && (
                    <ChatMessage sender="assistant">{working}</ChatMessage>
                  )}
                </>
              ) : null)}
          </ChatMessageList>
        </VStack>
      </VStack>
      <LatestButton atEnd={atEnd} onClick={stick} />
    </VStack>
  );
}
