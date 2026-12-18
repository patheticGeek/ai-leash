import { ChatMessageBubble, ChatToolCalls } from "@astryxdesign/core/Chat";
import { Icon } from "@astryxdesign/core/Icon";
import { Info } from "lucide-react";
import { memo } from "react";
import {
  type InlineMention,
  splitInlineMentions,
} from "../../../../lib/mentions";
import Markdown from "../../../../ui/Markdown";
import { MentionBadgeContext } from "../../../../ui/markdownContexts";
import type { PanelEntry } from "../../chatStreams";
import {
  isOutgoingMessage,
  isSubAgentResult,
  isSubAgentSpawn,
} from "../../entryGrouping";
import AttachmentChips from "./AttachmentChips";
import { FollowEventRow, InterChatMessage } from "./FromChat";
import MentionChips, { MentionToken } from "./MentionChips";
import MessageFooter from "./MessageFooter";
import { OutgoingMessage, SpawnedSubAgents } from "./Outgoing";
import SubAgentResult from "./SubAgentResult";
import SystemNotice from "./SystemNotice";
import { toolCallFor } from "./toolCalls";
import { turnInset } from "./turnInset";

export interface ChatEntryRendererProps {
  entry: PanelEntry;
  /** Its index in `entries` (a stable key for its tool-call row). */
  index: number;
  isLast: boolean;
  sending: boolean;
  copied: boolean;
  // Shared by every row (it gets the row's own text and index), so it can
  // stay one stable function and a row only re-renders when it changes.
  onCopy: (text: string, index: number) => void;
  onRetry: () => void;
  turnDuration: number | undefined;
  showFooter: boolean;
  // Whether the last reply's footer may show a Retry button at all — false
  // when the backend can't re-run a turn (`caps.retry`, e.g. an ACP agent)
  // or the transcript has no "send this again" of its own (e.g.
  // `SubAgentChatTab.tsx`), where the button would be a dead control.
  allowRetry: boolean;
}

// A local notice ("Conversation compacted: …"): its first line, with Show
// for the rest when there is more.
function InfoRow({ content }: { content: string }) {
  const [head, ...rest] = content.trim().split("\n");
  const body = rest.join("\n").trim();
  return (
    <SystemNotice icon={<Icon icon={Info} size="xsm" />} label={head ?? ""}>
      {body ? <Markdown content={body} /> : undefined}
    </SystemNotice>
  );
}

// The slash command a user message opens with ("/compact", "/review 12" →
// "/compact", "/review"), for `Markdown` to highlight. One path segment
// only, so a message that starts with a path ("/home/me/x") isn't one.
const LEADING_COMMAND = /^\/[A-Za-z][\w:-]*(?=\s|$)/;

function renderMentionBadge(mention: InlineMention) {
  return <MentionToken mention={mention} isInline />;
}

// The mentions a user message's text doesn't tag outside code (where
// `Markdown` draws them as inline badges), for the chip row under it.
function mentionsNotInline(content: string, mentions: string[]) {
  const prose = content
    .replace(/(`{3,})[\s\S]*?\1/g, "")
    .replace(/`[^`\n]*`/g, "");
  const inline = new Set(
    splitInlineMentions(prose, mentions)
      .filter((part) => typeof part !== "string")
      .map((part) => part.path),
  );
  // Lines from wherever else the text tagged it (inside code, say).
  const tagged = new Map<string, InlineMention>();
  for (const part of splitInlineMentions(content, mentions)) {
    if (typeof part !== "string" && !tagged.has(part.path)) {
      tagged.set(part.path, part);
    }
  }
  return mentions
    .filter((p) => !inline.has(p))
    .map((path) => tagged.get(path) ?? { path });
}

// Renders one transcript entry as its Astryx chat part — the counterpart to
// `ChatEntryList.tsx`, which groups entries (`entryGrouping.ts`) and wraps
// them in `ChatMessage`s. A user message is a filled bubble; one another
// chat sent, a note and a sub-agent's result (`SubAgentResult`) are
// `MessageLine`s on the right (a follow event's note, a one-line
// `FollowEventRow`: "You took over Task 70"), and what this chat sent (a
// `send_message`, a `spawn_sub_agent`: `Outgoing.tsx`) are `MessageLine`s
// on the left; an assistant reply is a
// full-width ghost bubble; local notices are `SystemNotice`s; a
// lone thinking/tool entry is a one-row `ChatToolCalls` (runs of them go
// through `ActivityGroup`). Also reused as-is by `SubAgentChatTab.tsx` (via
// `ChatEntryList`) with `allowRetry` off. `memo`'d: while a reply streams
// only the entry it grows gets a new object (`chatEntries.ts`), so every
// other row skips the re-render, given the stable props `ChatEntryList`
// passes.
function ChatEntryRenderer({
  entry,
  index,
  isLast,
  sending,
  copied,
  onCopy,
  onRetry,
  turnDuration,
  showFooter,
  allowRetry,
}: ChatEntryRendererProps) {
  if (entry.kind === "info") return <InfoRow content={entry.content} />;

  if (entry.kind === "note" && entry.notice) {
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
      <InterChatMessage
        kind="note"
        from={entry.from}
        content={entry.content}
        time={entry.time}
      />
    );
  }

  if (entry.kind === "text" && entry.role === "user" && entry.from) {
    return (
      <InterChatMessage
        kind="message"
        from={entry.from}
        content={entry.content}
        time={entry.time}
      />
    );
  }

  if (entry.kind === "text") {
    const isUser = entry.role === "user";
    const footer = showFooter ? (
      <MessageFooter
        time={entry.time}
        copied={copied}
        onCopy={() => onCopy(entry.content, index)}
        showRetry={!isUser && !sending && isLast && allowRetry}
        onRetry={onRetry}
        turnDuration={isUser ? undefined : turnDuration}
        isInset={!isUser}
      />
    ) : undefined;
    if (isUser) {
      const chips = entry.mentions
        ? mentionsNotInline(entry.content, entry.mentions)
        : [];
      return (
        <ChatMessageBubble metadata={footer}>
          <MentionBadgeContext.Provider value={renderMentionBadge}>
            <Markdown
              content={entry.content}
              mentions={entry.mentions}
              command={LEADING_COMMAND.exec(entry.content)?.[0]}
            />
          </MentionBadgeContext.Provider>
          {chips.length > 0 && <MentionChips mentions={chips} />}
          {entry.attachments && entry.attachments.length > 0 && (
            <AttachmentChips attachments={entry.attachments} />
          )}
        </ChatMessageBubble>
      );
    }
    return (
      <>
        <ChatMessageBubble variant="ghost" width="100%">
          {entry.content && (
            <Markdown content={entry.content} isStreaming={sending && isLast} />
          )}
          {/* Images an ACP agent sent in its reply. */}
          {entry.attachments && entry.attachments.length > 0 && (
            <AttachmentChips attachments={entry.attachments} />
          )}
        </ChatMessageBubble>
        {footer}
      </>
    );
  }

  if (isSubAgentResult(entry) && entry.kind === "tool") {
    return <SubAgentResult entry={entry} />;
  }

  if (isOutgoingMessage(entry) && entry.kind === "tool") {
    return <OutgoingMessage entry={entry} />;
  }

  if (isSubAgentSpawn(entry) && entry.kind === "tool") {
    return <SpawnedSubAgents entry={entry} />;
  }

  const call = toolCallFor(entry, index, isLast);
  return call ? (
    <ChatToolCalls
      calls={[call]}
      xstyle={[turnInset.inset, turnInset.fullWidth]}
    />
  ) : null;
}

export default memo(ChatEntryRenderer);
