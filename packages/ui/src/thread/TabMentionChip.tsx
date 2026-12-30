import type { InlineTabMention } from "@ai-leash/core/text";
import MentionPill from "../primitives/MentionPill";

// A terminal or a Browser tab named in a message (`@terminal:<handle>`,
// `@browser:<handle>`): a chip with what it was called when the message was
// sent. It only names it: the terminal or tab may be gone, or on another
// device.
export default function TabMentionChip({
  mention,
  isInline = false,
}: {
  mention: InlineTabMention;
  isInline?: boolean;
}) {
  const kind = mention.tab === "terminal" ? "Terminal" : "Browser tab";
  return (
    <MentionPill
      kind={mention.tab}
      label={mention.title}
      tooltip={`${kind} · ${mention.title}`}
      isInline={isInline}
    />
  );
}
