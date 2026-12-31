import {
  type InlineMention,
  type InlineTabMention,
  type InlineThreadMention,
  isInlineTabMention,
  isInlineThreadMention,
  leadingCommand,
  splitInlineMentions,
  tabMentionsOf,
} from "@ai-leash/core/text";
import {
  type AgentSwitch,
  agentSwitchLabel,
  isOutgoingMessage,
  isSubAgentMessage,
  isSubAgentResult,
  isSubAgentSpawn,
  isTerminalExit,
  modelFigure,
  modelName,
  type PanelEntry,
  type TurnFigures,
  turnFigures,
} from "@ai-leash/core/transcript";
import type { Attachment, TurnReport } from "@ai-leash/core/types";
import { ChatMessageBubble, ChatToolCalls } from "@astryxdesign/core/Chat";
import { VStack } from "@astryxdesign/core/VStack";
import { memo, useContext } from "react";
import {
  Markdown,
  MentionBadgeContext,
  TabMentionBadgeContext,
  ThreadMentionBadgeContext,
  ThreadMentionTokenContext,
} from "../primitives";
import AttachmentChips from "./AttachmentChips";
import { FollowEventRow, InterThreadMessage } from "./FromThread";
import MentionChips, { MentionToken } from "./MentionChips";
import MessageFooter from "./MessageFooter";
import {
  MessagedSubAgent,
  OutgoingMessage,
  SpawnedSubAgents,
} from "./Outgoing";
import SubAgentResult from "./SubAgentResult";
import SystemNotice from "./SystemNotice";
import TabMentionChip from "./TabMentionChip";
import TerminalExit from "./TerminalExit";
import { ThreadMentionById } from "./ThreadMentionChip";
import TouchMessageFooter from "./TouchMessageFooter";
import { ThreadCommandsContext } from "./threadCommandsContext";
import { ThreadSurfaceContext } from "./threadSurface";
import { toolCallFor } from "./toolCalls";
import { turnInset } from "./turnInset";
import { transcriptToolRows } from "./useTranscriptKeys";

export interface ThreadEntryProps {
  entry: PanelEntry;
  isLast: boolean;
  sending: boolean;
  copied: boolean;
  // Shared by every row (it gets the row's own text and id), so it can
  // stay one stable function and a row only re-renders when it changes.
  onCopy: (text: string, id: string) => void;
  onRetry: () => void;
  /** The same, where something else says it already. */
  workedFor?: number;
  /** The turn's figures, when this reply's footer is where they show. */
  turn: TurnFigures | undefined;
  showFooter: boolean;
  // Whether the last reply's footer may show a Retry button at all — false
  // when the backend can't re-run a turn (`caps.retry`, e.g. an ACP agent)
  // or the transcript has no "send this again" of its own (a sub-agent's),
  // where the button would be a dead control.
  allowRetry: boolean;
  /** Opens or folds an agent switch's handoff note whenever it changes. */
  isHandoffOpen?: boolean;
}

// A compaction (the agent's own, or "/compact"): a divider across the
// transcript, with Show for the summary the agent kept when there is one.
function CompactionRow({ summary }: { summary: string | undefined }) {
  return (
    <SystemNotice variant="divider" label="Context compacted">
      {summary ? <Markdown content={summary} /> : undefined}
    </SystemNotice>
  );
}

// The thread moved to another agent: a divider saying who and which model
// before and after ("Claude Code · Opus → GitHub Copilot · Auto"), and,
// while it's being written, that the previous agent is writing the new one
// a handoff note; once written, Show opens the note the new agent got. A
// failed one says why on hover.
function AgentSwitchRow({
  change,
  isOpen,
}: {
  change: AgentSwitch;
  isOpen: boolean | undefined;
}) {
  return (
    <SystemNotice
      variant="divider"
      label={agentSwitchLabel(change)}
      labelTooltip={change.error}
      isOpen={isOpen}
    >
      {change.note ? <Markdown content={change.note} /> : undefined}
    </SystemNotice>
  );
}

// The model that replied for a reply's footer: its name, and in full on
// hover.
function footerModel(report: TurnReport | undefined) {
  const name = modelName(report?.model);
  const detail = modelFigure(report?.model);
  return name && detail ? { name, detail } : undefined;
}

// A message's files, opened by the transcript's surface.
function EntryAttachments({ attachments }: { attachments: Attachment[] }) {
  const { onOpenAttachment, loadImage, onViewImages } =
    useContext(ThreadSurfaceContext);
  return (
    <AttachmentChips
      attachments={attachments}
      onOpenFile={onOpenAttachment}
      loadImage={loadImage}
      onViewImages={onViewImages}
    />
  );
}

function renderMentionBadge(mention: InlineMention) {
  return <MentionToken mention={mention} isInline />;
}

function renderThreadMentionBadge(ref: InlineThreadMention) {
  return <ThreadMentionById id={ref.thread} isInline />;
}

function renderTabMentionBadge(mention: InlineTabMention) {
  return <TabMentionChip mention={mention} isInline />;
}

// The mentions a user message's text doesn't tag outside code (where
// `Markdown` draws them as inline badges), for the chip row under it.
function notInline(
  content: string,
  mentions: string[],
  threads: string[],
  tabs: InlineTabMention[],
) {
  const prose = content
    .replace(/(`{3,})[\s\S]*?\1/g, "")
    .replace(/`[^`\n]*`/g, "");
  const inline = new Set<string>();
  for (const part of splitInlineMentions(prose, mentions, threads, tabs)) {
    if (typeof part === "string") continue;
    if (isInlineTabMention(part)) inline.add(`${part.tab}:${part.handle}`);
    else inline.add(isInlineThreadMention(part) ? part.thread : part.path);
  }
  // Lines from wherever else the text tagged it (inside code, say).
  const tagged = new Map<string, InlineMention>();
  for (const part of splitInlineMentions(content, mentions)) {
    if (typeof part === "string" || isInlineThreadMention(part)) continue;
    if (isInlineTabMention(part)) continue;
    if (!tagged.has(part.path)) tagged.set(part.path, part);
  }
  return {
    mentions: mentions
      .filter((p) => !inline.has(p))
      .map((path) => tagged.get(path) ?? { path }),
    threads: threads.filter((id) => !inline.has(id)),
    tabs: tabs.filter((t) => !inline.has(`${t.tab}:${t.handle}`)),
  };
}

// Renders one transcript entry as its Astryx thread part — the counterpart to
// `ThreadTranscript.tsx`, which groups entries (`entryGrouping.ts`) and wraps
// them in `ChatMessage`s. A user message is a filled bubble; one another
// thread sent, a note and a sub-agent's result (`SubAgentResult`) are
// `MessageLine`s on the right (a follow event's note, a one-line
// `FollowEventRow`: "You took over Task 70"), and what this thread sent (a
// `send_message`, a `spawn_sub_agent`: `Outgoing.tsx`) are `MessageLine`s
// on the left; an assistant reply is a
// full-width ghost bubble; a compaction is a divider `SystemNotice`; a
// lone thinking/tool entry is a one-row `ChatToolCalls` (runs of them go
// through `ActivityGroup`). A sub-agent's transcript is the same,
// with `allowRetry` off. `memo`'d: while a reply streams
// only the entry it grows gets a new object (`threadState.ts`), so every
// other row skips the re-render, given the stable props `ThreadTranscript`
// passes.
function ThreadEntry({
  entry,
  isLast,
  sending,
  copied,
  onCopy,
  onRetry,
  turn,
  workedFor,
  showFooter,
  allowRetry,
  isHandoffOpen,
}: ThreadEntryProps) {
  // The thread's commands: a user message that opens with one shows it
  // highlighted (`leadingCommand`).
  const commands = useContext(ThreadCommandsContext);
  const { onOpenReply } = useContext(ThreadSurfaceContext);
  if (entry.kind === "compaction") {
    return <CompactionRow summary={entry.summary} />;
  }
  if (entry.kind === "agent_switch") {
    return <AgentSwitchRow change={entry.change} isOpen={isHandoffOpen} />;
  }

  if (entry.kind === "note" && entry.notice && entry.notice !== "unknown") {
    return (
      <FollowEventRow
        notice={entry.notice}
        from={entry.from}
        content={entry.content}
      />
    );
  }

  if (entry.kind === "note") {
    return (
      <InterThreadMessage
        id={entry.id}
        kind="note"
        from={entry.from}
        content={entry.content}
      />
    );
  }

  if (entry.kind === "text" && entry.role === "user" && entry.from) {
    return (
      <InterThreadMessage
        id={entry.id}
        kind="message"
        from={entry.from}
        content={entry.content}
      />
    );
  }

  if (entry.kind === "text") {
    const isUser = entry.role === "user";
    const canRetry = !isUser && !sending && isLast && allowRetry;
    const model = isUser ? undefined : footerModel(turn?.report);
    const figures = isUser ? [] : turnFigures(turn?.report);
    const footer = !showFooter ? undefined : onOpenReply ? (
      <TouchMessageFooter
        time={entry.time}
        model={model?.name}
        copied={copied}
        onCopy={() => onCopy(entry.content, entry.id)}
        onOpen={
          isUser
            ? undefined
            : () =>
                onOpenReply({
                  text: entry.content,
                  time: entry.time,
                  model: model?.detail,
                  workedFor,
                  report: turn?.report,
                  canRetry,
                })
        }
      />
    ) : (
      <MessageFooter
        time={entry.time}
        copied={copied}
        onCopy={() => onCopy(entry.content, entry.id)}
        showRetry={canRetry}
        onRetry={onRetry}
        turnDuration={isUser ? undefined : turn?.seconds}
        figures={figures}
        model={model}
        isInset={!isUser}
      />
    );
    if (isUser) {
      const tabs = tabMentionsOf(entry.terminals, entry.browsers, entry.tasks);
      const chips =
        entry.mentions || entry.threads || tabs.length > 0
          ? notInline(
              entry.content,
              entry.mentions ?? [],
              entry.threads ?? [],
              tabs,
            )
          : null;
      return (
        <ChatMessageBubble metadata={footer}>
          <MentionBadgeContext.Provider value={renderMentionBadge}>
            <TabMentionBadgeContext.Provider value={renderTabMentionBadge}>
              <ThreadMentionBadgeContext.Provider
                value={renderThreadMentionBadge}
              >
                {/* Only the threads its trailer lists are chips (`threads`); a
                    token typed for anything else stays text. */}
                <ThreadMentionTokenContext.Provider value={null}>
                  <Markdown
                    content={entry.content}
                    mentions={entry.mentions}
                    threads={entry.threads}
                    tabs={tabs}
                    command={
                      leadingCommand(entry.content, commands) ?? undefined
                    }
                  />
                </ThreadMentionTokenContext.Provider>
              </ThreadMentionBadgeContext.Provider>
            </TabMentionBadgeContext.Provider>
          </MentionBadgeContext.Provider>
          {chips &&
            chips.mentions.length + chips.threads.length + chips.tabs.length >
              0 && <MentionChips {...chips} />}
          {entry.attachments && entry.attachments.length > 0 && (
            <EntryAttachments attachments={entry.attachments} />
          )}
        </ChatMessageBubble>
      );
    }
    return (
      // The footer belongs to its reply: closer than the turn's parts are.
      <VStack gap={1} align="start" width="100%">
        <ChatMessageBubble variant="ghost" width="100%">
          {entry.content && (
            <Markdown content={entry.content} isStreaming={sending && isLast} />
          )}
          {/* Images an ACP agent sent in its reply. */}
          {entry.attachments && entry.attachments.length > 0 && (
            <EntryAttachments attachments={entry.attachments} />
          )}
        </ChatMessageBubble>
        {footer}
      </VStack>
    );
  }

  if (isSubAgentResult(entry) && entry.kind === "tool") {
    return <SubAgentResult entry={entry} />;
  }

  if (isTerminalExit(entry) && entry.kind === "tool") {
    return <TerminalExit entry={entry} />;
  }

  if (isOutgoingMessage(entry) && entry.kind === "tool") {
    return <OutgoingMessage entry={entry} />;
  }

  if (isSubAgentMessage(entry) && entry.kind === "tool") {
    return <MessagedSubAgent entry={entry} />;
  }

  if (isSubAgentSpawn(entry) && entry.kind === "tool") {
    return <SpawnedSubAgents entry={entry} />;
  }

  const call = toolCallFor(entry);
  return call ? (
    <ChatToolCalls
      {...transcriptToolRows}
      calls={[call]}
      xstyle={[turnInset.inset, turnInset.fullWidth, turnInset.row]}
    />
  ) : null;
}

export default memo(ThreadEntry);
