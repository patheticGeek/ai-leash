import { formatDuration } from "@ai-leash/core/text";
import { ChatMessageMetadata } from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { sizeVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Check, Copy, RotateCcw } from "lucide-react";
import { Fragment } from "react";
import { MetaText } from "../primitives";
import { turnInset } from "./turnInset";
import { transcriptControl } from "./useTranscriptFocus";

interface MessageFooterProps {
  time: number;
  copied: boolean;
  onCopy: () => void;
  showRetry: boolean;
  onRetry: () => void;
  /** "Worked for <time>" — assistant replies only. */
  turnDuration: number | undefined;
  /**
   * The turn's figures ("$0.42", "2 permission denials", "Compacted
   * once"; `usageFigures.turnFigures`), shown before its time — on the
   * reply that closes the turn only.
   */
  figures?: string[];
  /**
   * Under a ghost (assistant) bubble: start at its text, not its edge (see
   * `turnInset`). Not the bubble's own `metadata` slot: that pulls the row
   * up by --spacing-1-5 to sit snug under a filled bubble, which crowds a
   * ghost one's last line.
   */
  isInset?: boolean;
}

// The metadata line under a text message (Astryx `ChatMessageMetadata`):
// its time; for the reply that closes a finished turn, what the turn cost
// and anything else it reported (permission denials, compactions), then,
// unless the turn is folded into a `WorkSummary`, how long it took; then
// copy and optional retry.
export default function MessageFooter({
  time,
  copied,
  onCopy,
  showRetry,
  onRetry,
  turnDuration,
  figures = [],
  isInset = false,
}: MessageFooterProps) {
  return (
    <ChatMessageMetadata
      xstyle={isInset ? turnInset.inset : undefined}
      timestamp={<Timestamp value={time} format="time" />}
      // A fragment, not a stack: its items join the metadata row itself, so
      // they share its gap, and "Worked for" gets the same "·" separator the
      // row puts after the timestamp.
      footer={
        <>
          {figures.map((figure) => (
            <Fragment key={figure}>
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {figure}
              </Text>
              <Text type="supporting" color="secondary" aria-hidden>
                ·
              </Text>
            </Fragment>
          ))}
          {turnDuration !== undefined && (
            <>
              <MetaText color="secondary">
                Worked for {formatDuration(turnDuration)}
              </MetaText>
              <Text type="supporting" color="secondary" aria-hidden>
                ·
              </Text>
            </>
          )}
          <HStack gap={0.5} vAlign="center">
            <IconButton
              {...transcriptControl}
              variant="ghost"
              size="sm"
              label={copied ? "Copied" : "Copy"}
              tooltip="Copy"
              icon={<Icon icon={copied ? Check : Copy} size="xsm" />}
              onClick={onCopy}
              xstyle={styles.action}
            />
            {showRetry && (
              <IconButton
                {...transcriptControl}
                variant="ghost"
                size="sm"
                label="Retry"
                tooltip="Retry"
                icon={<Icon icon={RotateCcw} size="xsm" />}
                onClick={onRetry}
                xstyle={styles.action}
              />
            )}
          </HStack>
        </>
      }
    />
  );
}

const styles = stylex.create({
  // The smallest IconButton (`sm`) is taller than the row's supporting text;
  // one --spacing-2 step down it is about the text's line height. Still
  // square: the icon-only button keeps its 1 / 1 aspect ratio.
  action: {
    height: `calc(${sizeVars["--size-element-sm"]} - ${spacingVars["--spacing-2"]})`,
  },
});
