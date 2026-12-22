import type { Attachment } from "@ai-leash/core/types";
import { AttachmentChips, PendingThumbnail } from "@ai-leash/ui/thread";
import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { Token } from "@astryxdesign/core/Token";
import { Paperclip } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/tauriApi";
import type { PendingAttachment } from "../../hooks/useAttachments";

// The composer's drawer of files attached in the box (`useAttachments`):
// a chip per staged file, a thumbnail per one still being read, and a
// "Drop to attach" target while files are dragged over the dock. Like
// Astryx's own drawer it collapses to an "N Attachments" summary
// (`ChatComposerDrawer`'s `count`) once it holds any; a drag over the dock
// opens it again so the drop target shows. `ThreadComposer` mounts it only
// while there is something to show, so a new batch starts open.
export default function AttachmentsDrawer({
  attachments,
  pending,
  isDragOver,
  onRemove,
}: {
  attachments: Attachment[];
  pending: PendingAttachment[];
  isDragOver: boolean;
  onRemove: (id: string) => void;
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
        onOpenFile={(id, isReveal) =>
          void api.openAttachment(id, isReveal).catch(() => {})
        }
        onRemove={onRemove}
        isInDrawer
      />
      {pending.map((p) => (
        <PendingThumbnail key={p.key} label={p.name} />
      ))}
      {isDragOver && (
        <Token label="Drop to attach" icon={<Paperclip size={14} />} />
      )}
    </ChatComposerDrawer>
  );
}
