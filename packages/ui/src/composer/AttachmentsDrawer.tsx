import type { Attachment } from "@ai-leash/core/types";
import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { Token } from "@astryxdesign/core/Token";
import { Paperclip } from "lucide-react";
import { useState } from "react";
import { AttachmentChips, PendingThumbnail } from "../thread";

// A file being copied in, shown as a loading chip.
export interface PendingAttachment {
  key: string;
  name: string;
}

// The composer's drawer of files attached in the box: a chip per staged
// file, a thumbnail per one still being read, and a "Drop to attach" target
// while files are dragged over the dock. Like Astryx's own drawer it
// collapses to an "N Attachments" summary (`ChatComposerDrawer`'s `count`)
// once it holds any; a drag over the dock opens it again so the drop target
// shows. `ComposerView` mounts it only while there is something to show, so a
// new batch starts open.
export default function AttachmentsDrawer({
  attachments,
  pending,
  isDragOver,
  onOpenFile,
  onRemove,
  onCancelPending,
  onFocusLost,
}: {
  attachments: readonly Attachment[];
  pending: readonly PendingAttachment[];
  isDragOver: boolean;
  onOpenFile?: (id: string, isReveal: boolean) => void;
  onRemove: (id: string) => void;
  // They take a while: each is named, with a way to call it off, by its key.
  onCancelPending?: (key: string) => void;
  // The last chip was removed with focus on it.
  onFocusLost?: () => void;
}) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const count = attachments.length + pending.length;
  return (
    <ChatComposerDrawer
      label="Attachments"
      aria-label="Attachments"
      count={count > 0 ? count : undefined}
      isCollapsed={isCollapsed && !isDragOver}
      onCollapsedChange={setIsCollapsed}
    >
      <AttachmentChips
        attachments={attachments}
        onOpenFile={onOpenFile}
        onRemove={onRemove}
        onFocusLost={onFocusLost}
        isInDrawer
      >
        {pending.map((p) =>
          onCancelPending ? (
            <Token
              key={p.key}
              size="sm"
              label={p.name}
              icon={<Paperclip size={12} />}
              onRemove={() => onCancelPending(p.key)}
            />
          ) : (
            <PendingThumbnail key={p.key} label={p.name} />
          ),
        )}
        {isDragOver && (
          <Token label="Drop to attach" icon={<Paperclip size={14} />} />
        )}
      </AttachmentChips>
    </ChatComposerDrawer>
  );
}
