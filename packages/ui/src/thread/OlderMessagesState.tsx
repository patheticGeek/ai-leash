import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Stack";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { RotateCcw } from "lucide-react";
import type { OlderMessages } from "./useOlderMessages";

const styles = stylex.create({
  // Over the transcript's top edge, not in it: a row there would move what's
  // being read each time it comes or goes.
  root: {
    position: "absolute",
    insetBlockStart: spacingVars["--spacing-2"],
    insetInline: 0,
    zIndex: 2,
    pointerEvents: "none",
  },
  button: { pointerEvents: "auto" },
});

// How reading the page before the first message goes.
export default function OlderMessagesState({
  older,
}: {
  older: OlderMessages;
}) {
  if (!older.isLoading && !older.error) return null;
  return (
    <HStack hAlign="center" xstyle={styles.root}>
      <Button
        variant="secondary"
        label={
          older.isLoading
            ? "Loading earlier messages…"
            : "Couldn't load earlier messages. Try again"
        }
        tooltip={older.isLoading ? undefined : (older.error ?? undefined)}
        icon={older.isLoading ? undefined : <RotateCcw size={16} />}
        isLoading={older.isLoading}
        onClick={older.onLoad}
        xstyle={styles.button}
      />
    </HStack>
  );
}
