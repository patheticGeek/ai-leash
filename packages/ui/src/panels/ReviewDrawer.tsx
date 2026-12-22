import { type ReviewComment, relativePath } from "@ai-leash/core/workspace";
import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { MessageSquare } from "lucide-react";

function shortLine(start: number, end: number) {
  return start === end ? `${start}` : `${start}–${end}`;
}

export interface ReviewDrawerProps {
  comments: readonly ReviewComment[];
  // Paths show relative to it.
  checkoutPath: string | null;
  onOpen: (comment: ReviewComment) => void;
  onDelete: (comment: ReviewComment) => void;
}

// The composer's drawer of draft review comments (left in the file editor or the Diff tab):
// one token per comment, `path:lines`, its text in the tooltip. Clicking one
// opens its file (the app decides where a removed line's goes); × deletes it. "Send review" is beside Send, since the
// drawer can collapse.
export function ReviewDrawer({
  comments,
  checkoutPath,
  onOpen,
  onDelete,
}: ReviewDrawerProps) {
  return (
    <ChatComposerDrawer
      label="Review comments"
      count={comments.length}
      aria-label="Review comments"
    >
      {comments.map((c) => (
        <Tooltip
          key={c.id}
          content={<Text maxLines={8}>{c.body}</Text>}
          delay={600}
        >
          <Token
            label={`${relativePath(c.path, checkoutPath)}:${shortLine(c.startLine, c.endLine)}${c.isRemoved ? " (removed)" : ""}`}
            icon={<MessageSquare size={14} />}
            onClick={() => onOpen(c)}
            onRemove={() => onDelete(c)}
          />
        </Tooltip>
      ))}
    </ChatComposerDrawer>
  );
}
