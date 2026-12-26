import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import * as stylex from "@stylexjs/stylex";
import { Check, Copy, EllipsisVertical } from "lucide-react";
import { transcriptControl } from "./useTranscriptKeys";

const styles = stylex.create({
  row: { alignSelf: "stretch", minWidth: 0 },
  words: { minWidth: 0 },
  // Drawn about as tall as the line's text, so the buttons read as part of
  // it. Astryx grows what a finger hits toward 44px on touch screens, without
  // moving anything.
  button: {
    flexShrink: 0,
    width: "1.25rem",
    height: "1.25rem",
    minWidth: "1.25rem",
    minHeight: "1.25rem",
  },
});

// The line under a message on a phone (`ThreadSurface.onOpenReply`): when, who,
// a dot, then Copy and for a reply the button to all else there is to it; the
// user's own message has Copy first, then when. The words are cut before a button ever is.
export default function TouchMessageFooter({
  time,
  model,
  copied,
  onCopy,
  onOpen,
}: {
  time: number;
  model?: string;
  copied: boolean;
  onCopy: () => void;
  /** Left out for the user's own message, which has nothing more. */
  onOpen?: () => void;
}) {
  const words = (
    <Text
      type="supporting"
      color="secondary"
      maxLines={1}
      hasTruncateTooltip={false}
      xstyle={styles.words}
    >
      <Timestamp value={time} format="time" />
      {model && ` · ${model}`}
    </Text>
  );
  const dot = (
    <Text type="supporting" color="secondary" aria-hidden>
      ·
    </Text>
  );
  const copy = (
    <IconButton
      {...transcriptControl}
      variant="ghost"
      size="sm"
      label={copied ? "Copied" : "Copy"}
      icon={<Icon icon={copied ? Check : Copy} size="xsm" color="secondary" />}
      onClick={onCopy}
      xstyle={styles.button}
    />
  );
  // The user's own message: Copy, then when, as on the computer.
  if (!onOpen) {
    return (
      <HStack gap={1} align="center" justify="end" xstyle={styles.row}>
        {copy}
        {dot}
        {words}
      </HStack>
    );
  }
  return (
    <HStack gap={1} align="center" justify="start" xstyle={styles.row}>
      {words}
      {dot}
      <HStack gap={1}>
        {copy}
        <IconButton
          {...transcriptControl}
          variant="ghost"
          size="sm"
          label="Reply options"
          aria-haspopup="dialog"
          icon={<Icon icon={EllipsisVertical} size="xsm" color="secondary" />}
          onClick={onOpen}
          xstyle={styles.button}
        />
      </HStack>
    </HStack>
  );
}
