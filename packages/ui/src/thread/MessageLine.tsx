import { ChatMessageBubble } from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { useClickableContainer } from "@astryxdesign/core/hooks";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Link } from "@astryxdesign/core/Link";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  colorVars,
  spacingVars,
  typeScaleVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { type ReactNode, useContext, useRef, useState } from "react";
import { Markdown } from "../primitives";
import { TouchPromptsContext } from "./promptContext";
import { rowIcon, turnInset } from "./turnInset";
import { transcriptControl } from "./useTranscriptKeys";

const styles = stylex.create({
  // A link on the line reads as part of it, in the muted text colour, until
  // it's hovered or focused.
  link: {
    color: {
      default: colorVars["--color-text-secondary"],
      ":hover": colorVars["--color-text-primary"],
      ":focus-visible": colorVars["--color-text-primary"],
    },
    minWidth: 0,
  },
  // The whole line toggles, so it reads as clickable. It takes at most 60%
  // of the transcript's width, on either side; its sender link truncates
  // inside that (the bubble it opens is not capped). A phone (Android's
  // compact width) has no room to leave.
  row: {
    cursor: "pointer",
    minWidth: 0,
    maxWidth: { default: "60%", "@media (max-width: 600px)": "100%" },
  },
  // Its button's height, all of which toggles.
  touchRow: { minHeight: spacingVars["--spacing-8"] },
  // Its name's line and the room over and under it, as high as the row.
  touchLink: {
    paddingBlock: `calc((${spacingVars["--spacing-8"]} - ${typeScaleVars["--text-supporting-size"]} * ${typeScaleVars["--text-supporting-leading"]}) / 2)`,
  },
  fixed: { flexShrink: 0 },
});

// Which lines (by `persistKey`) the user opened or closed, for the rest of
// the session, so one stays as left when the transcript remounts.
const remembered = new Map<string, boolean>();

interface MessageLineProps {
  /** Its kind's icon (lucide), shown until the line is hovered. */
  icon: LucideIcon;
  /** What it is: "Message from", "Note from", "Sub-agent finished". */
  label: string;
  /** Who it's from: a link to that thread, or a sub-agent's task. */
  sender?: ReactNode;
  /** After the sender: a status tag (Done / Failed). */
  tag?: ReactNode;
  /** Controls at the end (Open). */
  actions?: ReactNode;
  /** What opening it shows, as Markdown. */
  content: string;
  /** Remembers the open state under this key for the session. */
  persistKey: string;
  /** Something this thread sent (a message to another thread, a sub-agent's
   *  task): on the left, in the agent's turn, at its text's edge. */
  isOutgoing?: boolean;
}

// A message between this thread and another — one that came in (another
// thread's message or note, a sub-agent's result) on the right, where this
// thread's input sits, or one it sent (`isOutgoing`: a `send_message`, a
// sub-agent's task) on the left, in the agent's turn — as one line with no
// card around it and none of its text shown: its kind's icon, what it is
// and who it's from or to. Hovering the line (or focusing its toggle)
// turns the icon into the open/close chevron and brightens it from the
// muted text colour. Clicking the line (or the toggle, its keyboard
// control) opens the text under it in a filled bubble (the user's on the
// right, the agent's on the left); the sender or recipient is its own link
// to that thread, which doesn't toggle it.
export default function MessageLine({
  icon,
  label,
  sender,
  tag,
  actions,
  content,
  persistKey,
  isOutgoing = false,
}: MessageLineProps) {
  const [isOpen, setIsOpen] = useState(
    () => remembered.get(persistKey) ?? false,
  );
  const toggle = () => {
    remembered.set(persistKey, !isOpen);
    setIsOpen(!isOpen);
  };
  const isTouch = useContext(TouchPromptsContext);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const isActive = isHovered || isFocused;
  const rowRef = useRef<HTMLElement>(null);
  // Clicks on the sender link or Open are theirs; anywhere else toggles.
  const clickable = useClickableContainer({
    containerRef: rowRef,
    onClick: toggle,
  });
  const body = content.trim();
  return (
    <VStack gap={1.5} width="100%" hAlign={isOutgoing ? "start" : "end"}>
      <HStack
        ref={rowRef}
        gap={1.5}
        vAlign="center"
        // On either side the line keeps to the text edge: on the left the
        // turn's, its icon in the tool rows' status icons' column (`rowIcon`);
        // on the right the text of the user's bubbles. The bubble under it
        // keeps its own padding to the same edge.
        xstyle={[
          styles.row,
          turnInset.inset,
          turnInset.line,
          isTouch && styles.touchRow,
        ]}
        onClick={clickable.onClick}
        onPointerDown={clickable.onPointerDown}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <IconButton
          {...transcriptControl}
          variant="ghost"
          size="sm"
          label={isOpen ? "Hide message" : "Show message"}
          aria-expanded={isOpen}
          icon={
            <Icon
              icon={isActive ? (isOpen ? ChevronDown : ChevronRight) : icon}
              size="xsm"
              color={isActive ? "primary" : "secondary"}
            />
          }
          xstyle={rowIcon.button}
          onClick={toggle}
          onFocus={(e) =>
            setIsFocused(e.currentTarget.matches(":focus-visible"))
          }
          onBlur={() => setIsFocused(false)}
        />
        <Text
          type="supporting"
          color="secondary"
          textWrap="nowrap"
          xstyle={styles.fixed}
        >
          {label}
        </Text>
        {sender}
        {/* The sender's name gives way; the tag ("Not sent", "Failed") is
            never cut. */}
        {tag && <StackItem>{tag}</StackItem>}
        {actions}
      </HStack>
      {isOpen && (
        <ChatMessageBubble>
          {body ? <Markdown content={body} /> : <Text>(empty)</Text>}
        </ChatMessageBubble>
      )}
    </VStack>
  );
}

// A name on a `MessageLine` that opens what it names — another thread, a
// sub-agent's tab: plain muted text, brightening when hovered, truncating
// when the line runs out of room; `tooltip` says what clicking does.
export function LineLink({
  label,
  tooltip,
  onClick,
}: {
  label: string;
  tooltip: string;
  /** Without it the name is plain muted text. */
  onClick?: () => void;
}) {
  const isTouch = useContext(TouchPromptsContext);
  if (!onClick) {
    return (
      <Text type="supporting" color="secondary" maxLines={1}>
        {label}
      </Text>
    );
  }
  return (
    <Link
      {...transcriptControl}
      type="supporting"
      color="inherit"
      maxLines={1}
      tooltip={tooltip}
      onClick={onClick}
      xstyle={[styles.link, isTouch && styles.touchLink]}
    >
      {label}
    </Link>
  );
}
