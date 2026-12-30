import type { InlineTabMention } from "@ai-leash/core/text";
import { useContext } from "react";
import MentionPill from "../primitives/MentionPill";
import { type FoundTab, ThreadSurfaceContext } from "./threadSurface";

const NAMED_ONLY: FoundTab = { isGone: false };

function Chip({
  mention,
  isInline,
  found: { isGone, onOpen },
}: {
  mention: InlineTabMention;
  isInline: boolean;
  found: FoundTab;
}) {
  const kind = mention.tab === "terminal" ? "Terminal" : "Browser tab";
  const name = `${kind} · ${mention.title}`;
  const open = isGone ? undefined : onOpen;
  return (
    <MentionPill
      kind={mention.tab}
      label={mention.title}
      tooltip={isGone ? `${name} · closed` : name}
      isGone={isGone}
      isInline={isInline}
      description={open ? `Open ${mention.title}` : undefined}
      onClick={open}
    />
  );
}

// A terminal or a Browser tab named in a message (`@terminal:<handle>`,
// `@browser:<handle>`): a chip with what it was called when the message was
// sent. Clicking it shows its tab, as the surface's `ResolveTabMention` finds
// it; one that's been closed is a dashed chip, and where the app has none of
// them it only names it.
export default function TabMentionChip({
  mention,
  isInline = false,
}: {
  mention: InlineTabMention;
  isInline?: boolean;
}) {
  const { ResolveTabMention } = useContext(ThreadSurfaceContext);
  if (!ResolveTabMention) {
    return <Chip mention={mention} isInline={isInline} found={NAMED_ONLY} />;
  }
  return (
    <ResolveTabMention mention={mention}>
      {(found) => <Chip mention={mention} isInline={isInline} found={found} />}
    </ResolveTabMention>
  );
}
