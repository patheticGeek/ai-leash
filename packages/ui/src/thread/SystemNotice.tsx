import { Card } from "@astryxdesign/core/Card";
import {
  ChatSystemMessage,
  type ChatSystemMessageVariant,
} from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useState } from "react";
import { turnInset } from "./turnInset";
import { transcriptControl } from "./useTranscriptKeys";

const styles = stylex.create({
  // Fixed parts of the line: never squeezed.
  fixed: { flexShrink: 0 },
  // Its height is the transcript's one-line rows' (`turnInset.line`). A divider
  // is as tall as the `sm` text in it, and isn't centred in a taller box.
  line: { paddingBlock: 0 },
  divider: { paddingBlock: spacingVars["--spacing-0-5"] },
});

// Which notices (by `persistKey`) the user opened or closed, for the rest of
// the session, so one stays as left when the transcript remounts (switching
// threads, reopening a tab).
const remembered = new Map<string, boolean>();

interface SystemNoticeProps {
  /** Shown before the label (`default` only: a divider shows none). */
  icon?: ReactNode;
  label: string;
  /** Shown on hovering the label (why a handoff failed, say). */
  labelTooltip?: string;
  /**
   * `divider` puts the line between two rules across the transcript, for
   * something that splits the thread (a compaction).
   */
  variant?: ChatSystemMessageVariant;
  /** Whether the detail starts open. Defaults to closed. */
  isDefaultOpen?: boolean;
  /** Opens or folds it whenever it changes; left out, only its reader does. */
  isOpen?: boolean;
  /** Remembers the open state under this key for the session. */
  persistKey?: string;
  /** What Show reveals under the line; omit for a plain notice. */
  children?: ReactNode;
}

// A non-sender line in the transcript (the system prompt with an icon, a
// compaction as a divider) as an Astryx `ChatSystemMessage`. With
// `children` it gets a Show / Hide link that opens the detail in a muted
// card under it — rendered only while open, so a long summary or prompt
// isn't in the DOM until asked for.
export default function SystemNotice({
  icon,
  label,
  labelTooltip,
  variant = "default",
  isDefaultOpen = false,
  isOpen: wantsOpen,
  persistKey,
  children,
}: SystemNoticeProps) {
  const [isOpen, setIsOpen] = useState(
    () =>
      (persistKey !== undefined ? remembered.get(persistKey) : undefined) ??
      isDefaultOpen,
  );
  const [lastWanted, setLastWanted] = useState<boolean>();
  if (wantsOpen !== lastWanted) {
    setLastWanted(wantsOpen);
    if (wantsOpen !== undefined) setIsOpen(wantsOpen);
  }
  const toggle = () => {
    const next = !isOpen;
    if (persistKey) remembered.set(persistKey, next);
    setIsOpen(next);
  };
  const hasDetail = children != null;
  return (
    <VStack gap={2} width="100%">
      <ChatSystemMessage
        variant={variant}
        icon={icon}
        xstyle={
          variant === "divider" ? styles.divider : [styles.line, turnInset.line]
        }
      >
        {/* A divider's label is a plain block: this keeps the button on the
            text's line, spaced as the default variant's own row spaces it. */}
        <HStack gap={1.5} vAlign="center">
          {labelTooltip ? (
            <Tooltip content={<Text maxLines={8}>{labelTooltip}</Text>}>
              <Text type="supporting" color="secondary">
                {label}
              </Text>
            </Tooltip>
          ) : (
            <Text type="supporting" color="secondary">
              {label}
            </Text>
          )}
          {hasDetail && (
            <Link
              {...transcriptControl}
              type="supporting"
              aria-expanded={isOpen}
              xstyle={styles.fixed}
              onClick={toggle}
            >
              {isOpen ? "Hide" : "Show"}
            </Link>
          )}
        </HStack>
      </ChatSystemMessage>
      {hasDetail && isOpen && (
        <Card variant="muted" padding={3}>
          {children}
        </Card>
      )}
    </VStack>
  );
}
