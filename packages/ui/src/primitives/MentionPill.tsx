import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Bot,
  FileText,
  Folder,
  Globe,
  MessageSquare,
  MessageSquareOff,
  SquareKanban,
  SquareTerminal,
} from "lucide-react";
import { useRef } from "react";
import { createPortal } from "react-dom";

const ICONS = {
  file: FileText,
  folder: Folder,
  thread: MessageSquare,
  task: SquareKanban,
  subAgent: Bot,
  terminal: SquareTerminal,
  browser: Globe,
};

export type MentionPillKind = keyof typeof ICONS;

const styles = stylex.create({
  // A long title truncates (Token cuts its label with an ellipsis) rather
  // than taking a whole line.
  chip: { maxWidth: `min(100%, calc(5 * ${spacingVars["--spacing-12"]}))` },
  // Sits in a line of text, centred on it rather than on its baseline, and
  // a little short of it, so its line is no taller than the others.
  inline: {
    verticalAlign: "middle",
    height: `calc(${spacingVars["--spacing-5"]} - 2 * ${borderVars["--border-width"]})`,
  },
  // What it names is gone.
  gone: {
    borderWidth: borderVars["--border-width"],
    borderStyle: "dashed",
    borderColor: colorVars["--color-border-emphasized"],
    backgroundColor: "transparent",
    color: colorVars["--color-text-secondary"],
  },
  // Not there yet: what a drop would add.
  ghost: {
    borderWidth: borderVars["--border-width"],
    borderStyle: "dashed",
    borderColor: colorVars["--color-accent"],
    backgroundColor: "transparent",
    color: colorVars["--color-text-accent"],
  },
});

// The one chip for something a message mentions (a file, folder, thread, task,
// terminal or Browser tab), in the message box and in a sent message: its
// kind's icon and its name, its kind and full name on hover (`tooltip`).
export default function MentionPill({
  kind,
  label,
  tooltip,
  isGone = false,
  isInline = false,
  isGhost = false,
  description,
  onClick,
  into,
}: {
  kind: MentionPillKind;
  label: string;
  tooltip: string;
  isGone?: boolean;
  /** In a line of text, rather than in a row of chips. */
  isInline?: boolean;
  /** A preview of one that would be added. */
  isGhost?: boolean;
  /** What a click does, for assistive technology. */
  description?: string;
  onClick?: () => void;
  /** A node in an editor's text to draw the chip in. The tooltip's layer
   * stays here, out of the text. */
  into?: Element;
}) {
  // Beside the chip, not around it: a chip sits in a line of text, where the
  // tooltip's own wrapper (a div) can't be.
  const chipRef = useRef<HTMLElement>(null);
  const Icon = isGone && kind === "thread" ? MessageSquareOff : ICONS[kind];
  const token = (
    <Token
      ref={chipRef}
      size="sm"
      label={label}
      icon={<Icon size={12} />}
      description={description}
      onClick={onClick}
      xstyle={[
        styles.chip,
        isInline && styles.inline,
        isGone && styles.gone,
        isGhost && styles.ghost,
      ]}
    />
  );
  return (
    <>
      {into ? createPortal(token, into) : token}
      <Tooltip anchorRef={chipRef} content={tooltip} delay={400} />
    </>
  );
}
