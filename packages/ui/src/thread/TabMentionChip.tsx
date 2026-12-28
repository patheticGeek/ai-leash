import type { InlineTabMention } from "@ai-leash/core/text";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { Globe, SquareTerminal } from "lucide-react";
import { useRef } from "react";

const styles = stylex.create({
  // A long title truncates rather than running past the bubble.
  chip: { maxWidth: "100%" },
  // Sits in a line of message text, centred on it, like the other mentions'.
  inline: { verticalAlign: "middle" },
});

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
  // Beside the chip, not around it, as `ThreadMentionChip` has it.
  const chipRef = useRef<HTMLElement>(null);
  const isTerminal = mention.tab === "terminal";
  const kind = isTerminal ? "Terminal" : "Browser tab";
  return (
    <>
      <Token
        ref={chipRef}
        size="sm"
        label={mention.title}
        icon={isTerminal ? <SquareTerminal size={12} /> : <Globe size={12} />}
        xstyle={[styles.chip, isInline && styles.inline]}
      />
      <Tooltip
        anchorRef={chipRef}
        content={`${kind}: ${mention.title}`}
        delay={400}
      />
    </>
  );
}
