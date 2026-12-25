import type { TaskNotice } from "@ai-leash/core/types";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { Hand, Inbox, Play, Undo2 } from "lucide-react";
import { useContext } from "react";
import MessageLine, { LineLink } from "./MessageLine";
import { ThreadSurfaceContext, threadSourceText } from "./threadSurface";
import { rowIcon, turnInset } from "./turnInset";

// The thread a message came from or went to, as a muted link that opens it:
// a task as "Task 42 · title", the project thread, or a thread's name, then its
// project when it's another one's, truncating when the line runs out of room.
// The tooltip has the full name. One it can't name (gone, or not listed) is
// "another thread".
export default function FromThread({ id }: { id: string }) {
  const { ResolveThread, onOpenThread } = useContext(ThreadSurfaceContext);
  return (
    <ResolveThread target={{ kind: "id", id }}>
      {(thread) => {
        const label =
          thread?.source.status === "found"
            ? threadSourceText(thread.source)
            : "another thread";
        return (
          <LineLink
            label={label}
            tooltip={`Open ${label}`}
            onClick={onOpenThread && (() => onOpenThread(id))}
          />
        );
      }}
    </ResolveThread>
  );
}

// A message another thread sent (task thread ↔ project thread: a user-role
// message with `from`, or a `board::messaging` note): an `MessageLine` on
// the right, "Message from" / "Note from" and the sender linking to its
// thread, its text hidden until the line is opened. A note is context this
// thread's agent reads on its next turn, without one being started for it.
export function InterThreadMessage({
  id,
  kind,
  from,
  content,
}: {
  /** Its entry's. */
  id: string;
  kind: "message" | "note";
  from?: string;
  content: string;
}) {
  const prefix = kind === "note" ? "Note from" : "Message from";
  return (
    <MessageLine
      icon={Inbox}
      label={from ? prefix : `${prefix} another thread`}
      sender={from ? <FromThread id={from} /> : undefined}
      content={content}
      persistKey={`${kind}:${id}`}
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
  Exclude<TaskNotice, "unknown">,
  { label: string; icon: typeof Play }
> = {
  started: { label: "You started", icon: Play },
  taken_over: { label: "You took over", icon: Hand },
  handed_back: { label: "You handed back", icon: Undo2 },
};

// The project thread's note that the user started, took over or handed back
// a task it follows (`board::messaging::FollowEvent`): one small muted line
// on the right, at most 60% wide, "You took over" and the task linking to its thread, in place
// of the text the agent got (which its tooltip has).
export function FollowEventRow({
  notice,
  from,
  content,
}: {
  notice: keyof typeof FOLLOW_EVENTS;
  from?: string;
  content: string;
}) {
  const { label, icon } = FOLLOW_EVENTS[notice];
  return (
    <HStack hAlign="end" width="100%">
      <HStack
        gap={1.5}
        vAlign="center"
        xstyle={[styles.followRow, turnInset.inset, turnInset.line]}
      >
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
        {from && <FromThread id={from} />}
      </HStack>
    </HStack>
  );
}
