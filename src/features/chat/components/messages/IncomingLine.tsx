import { ChatMessageBubble } from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { useClickableContainer } from "@astryxdesign/core/hooks";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import Markdown from "../../../../ui/Markdown";

const styles = stylex.create({
  // The whole line toggles, so it reads as clickable.
  row: { cursor: "pointer", minWidth: 0, maxWidth: "100%" },
  fixed: { flexShrink: 0 },
});

// Which lines (by `persistKey`) the user opened or closed, for the rest of
// the session, so one stays as left when the transcript remounts.
const remembered = new Map<string, boolean>();

interface IncomingLineProps {
  /** Its kind's icon (lucide), shown until the line is hovered. */
  icon: LucideIcon;
  /** What it is: "Message from", "Note from", "Sub-agent finished". */
  label: string;
  /** Who it's from: a link to that chat, or a sub-agent's task. */
  sender?: ReactNode;
  /** After the sender: a status tag (Done / Failed). */
  tag?: ReactNode;
  /** Controls at the end (Open). */
  actions?: ReactNode;
  /** What opening it shows, as Markdown. */
  content: string;
  /** Remembers the open state under this key for the session. */
  persistKey: string;
}

// Something that came into this chat from elsewhere — another chat's
// message or note, a sub-agent's result — as one line on the right, where
// this chat's input sits, with no card around it and none of its text
// shown: its kind's icon, what it is and who sent it. Hovering the line
// (or focusing its toggle) turns the icon into the open/close chevron and
// brightens it from the muted text colour. Clicking the line (or the
// toggle, its keyboard control) opens the text under it in a filled bubble
// like the user's own messages; the sender is its own link to that chat,
// which doesn't toggle it.
export default function IncomingLine({
  icon,
  label,
  sender,
  tag,
  actions,
  content,
  persistKey,
}: IncomingLineProps) {
  const [isOpen, setIsOpen] = useState(
    () => remembered.get(persistKey) ?? false,
  );
  const toggle = () => {
    remembered.set(persistKey, !isOpen);
    setIsOpen(!isOpen);
  };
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
    <VStack gap={1.5} width="100%" hAlign="end">
      <HStack
        ref={rowRef}
        gap={1}
        vAlign="center"
        xstyle={styles.row}
        onClick={clickable.onClick}
        onPointerDown={clickable.onPointerDown}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <IconButton
          variant="ghost"
          size="sm"
          label={isOpen ? "Hide message" : "Show message"}
          aria-expanded={isOpen}
          icon={
            <Icon
              icon={isActive ? (isOpen ? ChevronDown : ChevronRight) : icon}
              color={isActive ? "primary" : "secondary"}
            />
          }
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
        {tag}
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
