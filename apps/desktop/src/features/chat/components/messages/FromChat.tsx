import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { Hand, Inbox, Play, Undo2 } from "lucide-react";
import { useConversation } from "../../../../data/conversations";
import { taskLabel } from "../../../../lib/taskLabel";
import type { FollowNotice } from "../../../../lib/tauriApi";
import { useAppStore } from "../../../../store";
import MessageLine, { LineLink } from "./MessageLine";
import { rowIcon } from "./turnInset";

interface ChatSource {
  /** The whole name: "Task 42 · Fix login", "Project chat", a chat's title. */
  label: string;
}

// How a message from another conversation names its sender: the project
// chat, a task by number and title ("Task 42 · Fix login"), or a chat by title.
function useChatSource(id: string | null | undefined): ChatSource {
  const conversation = useConversation(id);
  if (!conversation) return { label: "another chat" };
  if (conversation.role === "project") return { label: "Project chat" };
  if (conversation.taskNumber != null) {
    const title = conversation.title || undefined;
    const number = taskLabel(conversation.taskNumber);
    return { label: title ? `${number} · ${title}` : number };
  }
  return { label: conversation.title ?? "Untitled chat" };
}

// The chat a message came from or went to, as a muted link that opens it:
// a task as "Task 42 · title", the project chat, or a chat's name, truncating
// when the line runs out of room. The tooltip has the full name.
export default function FromChat({ id }: { id: string }) {
  const { label } = useChatSource(id);
  const openConversation = useAppStore((s) => s.openConversation);
  return (
    <LineLink
      label={label}
      tooltip={`Open ${label}`}
      onClick={() => void openConversation(id)}
    />
  );
}

// A message another chat sent (task chat ↔ project chat: a user-role
// message with `from`, or a `board::messaging` note): an `MessageLine` on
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
    <MessageLine
      icon={Inbox}
      label={from ? prefix : `${prefix} ${label}`}
      sender={from ? <FromChat id={from} /> : undefined}
      content={content}
      persistKey={`${kind}:${from}:${time}`}
    />
  );
}

const styles = stylex.create({
  // At most 60% of the transcript's width, like a `MessageLine`; the task
  // link truncates inside it.
  followRow: { minWidth: 0, maxWidth: "60%" },
  fixed: { flexShrink: 0 },
});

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
// on the right, at most 60% wide, "You took over" and the task linking to its chat, in place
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
    <HStack hAlign="end" width="100%">
      <HStack gap={1.5} vAlign="center" xstyle={styles.followRow}>
        <HStack hAlign="center" vAlign="center" xstyle={rowIcon.box}>
          <Icon icon={icon} size="xsm" color="secondary" />
        </HStack>
        <Tooltip content={content} hasHoverIndication={false}>
          <Text
            type="supporting"
            color="secondary"
            textWrap="nowrap"
            xstyle={styles.fixed}
          >
            {label}
          </Text>
        </Tooltip>
        {from && <FromChat id={from} />}
      </HStack>
    </HStack>
  );
}
