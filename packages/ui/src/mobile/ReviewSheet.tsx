import type { ReviewComment } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { X } from "lucide-react";
import { PhoneNote, PhoneRows } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

/** The comments left on what changed in the thread's checkout. */
export interface MessageReview {
  comments: readonly ReviewComment[];
  onOpen: (comment: ReviewComment) => void;
  onDelete: (comment: ReviewComment) => void;
  // All of them, with what's in the box as an overall note.
  onSend: () => void;
  isSending: boolean;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

// The comments that wait to be sent, and sending them.
export function ReviewSheet({
  isOpen,
  onClose,
  review,
  isRunning,
  cannotSend = false,
}: {
  isOpen: boolean;
  onClose: () => void;
  review: MessageReview;
  // It's queued then.
  isRunning: boolean;
  cannotSend?: boolean;
}) {
  const { comments, onOpen, onDelete, onSend, isSending } = review;
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Review comments">
      <PhoneRows
        label="Review comments"
        onActivate={(id) => {
          const comment = comments.find((c) => c.id === id);
          if (comment) onOpen(comment);
        }}
        rows={comments.map((comment) => {
          const { startLine, endLine, isRemoved } = comment;
          const lines =
            startLine === endLine
              ? `line ${startLine}`
              : `lines ${startLine} to ${endLine}`;
          return {
            id: comment.id,
            label: comment.body,
            description: `${nameOf(comment.path)}, ${isRemoved ? "removed " : ""}${lines}`,
            buttons: [
              {
                label: "Delete",
                icon: X,
                onClick: () => onDelete(comment),
              },
            ],
          };
        })}
      />
      <PhoneNote>
        They go as one message, with what's in the message box as an overall
        note.
      </PhoneNote>
      <SheetForm>
        <Button
          variant="primary"
          size="lg"
          width="100%"
          label={`${isRunning ? "Queue" : "Send"} review (${comments.length})`}
          isLoading={isSending}
          isDisabled={cannotSend}
          onClick={() => {
            onSend();
            onClose();
          }}
        />
      </SheetForm>
    </PhoneSheet>
  );
}
