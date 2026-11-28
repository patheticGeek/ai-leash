import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useState } from "react";
import Markdown from "../../../../ui/Markdown";

// A body longer than this starts cut to `PREVIEW_LINES` lines.
const LONG_CHARS = 280;
const LONG_LINES = 4;
const PREVIEW_LINES = 4;

const styles = stylex.create({
  // Cut to a few lines while closed. WebKit's line clamp counts lines
  // across the Markdown's block children, so a list or second paragraph
  // still stops at the same height.
  clamped: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: PREVIEW_LINES,
    overflow: "hidden",
  },
  // The header's sender link and tag shrink before the time does. It's the
  // `chat-source` container `FromChat`'s narrow query reads (which drops a
  // task's title); keep the name in step with `NARROW` there.
  grow: {
    minWidth: 0,
    flexGrow: 1,
    containerType: "inline-size",
    containerName: "chat-source",
  },
  fixed: { flexShrink: 0 },
});

// Which cards (by `persistKey`) the user expanded or collapsed, for the rest
// of the session, so one stays as left when the transcript remounts.
const remembered = new Map<string, boolean>();

export function isLongText(text: string): boolean {
  return text.length > LONG_CHARS || text.split("\n").length > LONG_LINES;
}

interface IncomingCardProps {
  /** Leads the header: what kind of thing this is. */
  icon: ReactNode;
  /** Who it's from: a link to that chat, or a sub-agent's task. */
  sender: ReactNode;
  /** A muted tag after the sender ("Note", "Done"). */
  tag?: ReactNode;
  /** Controls at the header's end, before the time (Open). */
  actions?: ReactNode;
  /** When it arrived, ms. */
  time?: number;
  /** The body, as Markdown. Omit for a header-only card. */
  content?: string;
  /** Remembers the expanded state under this key for the session. */
  persistKey: string;
}

// Something that came into this chat from elsewhere — another chat's
// message or note, a sub-agent's result — on the right, where this chat's
// input sits, as an outlined card rather than the filled bubble of what the
// user typed: a header (icon, sender, tag, time) and the body, cut to a few
// lines with Show more when long.
export default function IncomingCard({
  icon,
  sender,
  tag,
  actions,
  time,
  content,
  persistKey,
}: IncomingCardProps) {
  const body = content?.trim() ?? "";
  const isLong = isLongText(body);
  const [isOpen, setIsOpen] = useState(
    () => remembered.get(persistKey) ?? false,
  );
  const toggle = () => {
    remembered.set(persistKey, !isOpen);
    setIsOpen(!isOpen);
  };
  return (
    // The share of the column a user bubble may take at most, so the two
    // line up on the right; a fixed width, as the header is a size
    // container and can't size the card from its content.
    <Card padding={3} width="80%">
      <VStack gap={2}>
        <HStack gap={2} vAlign="center">
          {icon}
          <HStack gap={2} vAlign="center" xstyle={styles.grow}>
            {sender}
            {tag}
          </HStack>
          {actions}
          {time !== undefined && (
            <Text
              type="supporting"
              color="secondary"
              textWrap="nowrap"
              xstyle={styles.fixed}
            >
              <Timestamp value={time} format="time" />
            </Text>
          )}
        </HStack>
        {body && (
          <VStack xstyle={isLong && !isOpen ? styles.clamped : undefined}>
            <Markdown content={body} />
          </VStack>
        )}
        {isLong && (
          <HStack>
            <Button
              variant="ghost"
              size="sm"
              label={isOpen ? "Show less" : "Show more"}
              aria-expanded={isOpen}
              onClick={toggle}
            />
          </HStack>
        )}
      </VStack>
    </Card>
  );
}
