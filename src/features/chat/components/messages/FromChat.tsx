import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { ArrowUpRight, Hand, Inbox, Play, Undo2 } from "lucide-react";
import { useConversation } from "../../../../data/conversations";
import type { FollowNotice } from "../../../../lib/tauriApi";
import { useAppStore } from "../../../../store";
import IncomingLine from "./IncomingLine";

const styles = stylex.create({
  number: { flexShrink: 0 },
  // A task's title gives way first when the line runs out of room.
  title: { minWidth: 0, flexShrink: 1 },
});

interface ChatSource {
  /** The whole name: "#42 · Fix login", "Project chat", a chat's title. */
  label: string;
  /** A task chat's number, shown apart so it never truncates. */
  taskNumber?: number;
  /** A task chat's title, if it has one. */
  title?: string;
}

// How a message from another conversation names its sender: the project
// chat, a task by number and title ("#42 · Fix login"), or a chat by title.
function useChatSource(id: string | null | undefined): ChatSource {
  const conversation = useConversation(id);
  if (!conversation) return { label: "another chat" };
  if (conversation.role === "project") return { label: "Project chat" };
  if (conversation.taskNumber != null) {
    const title = conversation.title || undefined;
    const number = `#${conversation.taskNumber}`;
    return {
      label: title ? `${number} · ${title}` : number,
      taskNumber: conversation.taskNumber,
      title,
    };
  }
  return { label: conversation.title ?? "Untitled chat" };
}

// The sender of an inter-chat message, as a link to that conversation. A
// task shows "#42 · title" with the title truncating, so the number always
// shows; any other chat is its name, truncating. The tooltip has the full
// name.
export default function FromChat({ id }: { id: string }) {
  const { label, taskNumber, title } = useChatSource(id);
  const openConversation = useAppStore((s) => s.openConversation);
  return (
    <Button
      variant="ghost"
      size="sm"
      label={label}
      tooltip={`Open ${label}`}
      endContent={<Icon icon={ArrowUpRight} size="sm" />}
      onClick={() => void openConversation(id)}
    >
      {taskNumber != null ? (
        <HStack as="span" gap={1} vAlign="center">
          <Text
            type="inherit"
            color="inherit"
            textWrap="nowrap"
            xstyle={styles.number}
          >
            {`#${taskNumber}`}
          </Text>
          {title && (
            <Text
              type="inherit"
              color="inherit"
              maxLines={1}
              hasTruncateTooltip={false}
              xstyle={styles.title}
            >
              {`· ${title}`}
            </Text>
          )}
        </HStack>
      ) : undefined}
    </Button>
  );
}

// A message another chat sent (task chat ↔ project chat: a user-role
// message with `from`, or a `board::messaging` note): an `IncomingLine` on
// the right, "Message from" / "Note from" and the sender linking to its
// chat, its text hidden until the line is opened. A note is context this
// chat's agent reads on its next turn, without one being started for it.
export function InterChatMessage({
  kind,
  from,
  content,
  time,
}: {
  kind: "message" | "note";
  from: string | null;
  content: string;
  time: number;
}) {
  const { label } = useChatSource(from);
  const prefix = kind === "note" ? "Note from" : "Message from";
  return (
    <IncomingLine
      icon={Inbox}
      label={from ? prefix : `${prefix} ${label}`}
      sender={from ? <FromChat id={from} /> : undefined}
      content={content}
      persistKey={`${kind}:${from}:${time}`}
    />
  );
}

// What each follow event's line says before the task's link, and its icon.
const FOLLOW_EVENTS: Record<
  FollowNotice,
  { label: string; icon: typeof Play }
> = {
  started: { label: "You started", icon: Play },
  taken_over: { label: "You took over", icon: Hand },
  handed_back: { label: "You handed back", icon: Undo2 },
};

// The project chat's note that the user started, took over or handed back
// a task it follows (`board::messaging::FollowEvent`): one small muted line
// on the right, "You took over" and the task linking to its chat, in place
// of the text the agent got (which its tooltip has).
export function FollowEventRow({
  notice,
  from,
  content,
}: {
  notice: FollowNotice;
  from: string | null;
  content: string;
}) {
  const { label, icon } = FOLLOW_EVENTS[notice];
  return (
    <HStack gap={1} vAlign="center" hAlign="end" width="100%">
      <Icon icon={icon} size="sm" color="secondary" />
      <Tooltip content={content} hasHoverIndication={false}>
        <Text type="supporting" color="secondary" textWrap="nowrap">
          {label}
        </Text>
      </Tooltip>
      {from && <FromChat id={from} />}
    </HStack>
  );
}
