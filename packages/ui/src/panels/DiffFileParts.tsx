import type { GitDiffFile } from "@ai-leash/core/types";
import { gitMarker } from "@ai-leash/core/workspace";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";

// What a changed file's row has, in the Diff tab and on the phone.

const styles = stylex.create({
  success: { color: colorVars["--color-text-success"] },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
  counts: { marginInlineStart: "auto", flexShrink: 0 },
});

// How it changed, as a letter; in words, and whether it's staged, on hover.
export function ChangeLetter({
  file,
  size = "xsm",
}: {
  file: GitDiffFile;
  size?: "xsm" | "base";
}) {
  const { letter, tone, label } = gitMarker({
    change: file.change,
    isStaged: file.staging === "staged",
  });
  const inWords =
    file.staging === "partly" ? `${label} (partly staged)` : label;
  return (
    <Tooltip content={inWords} hasHoverIndication={false}>
      <Text type="code" size={size} aria-label={inWords} xstyle={styles[tone]}>
        {letter}
      </Text>
    </Tooltip>
  );
}

export function Counts({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  return (
    <HStack gap={1.5} vAlign="center" xstyle={styles.counts}>
      <Text type="code" size="xsm" xstyle={styles.success}>
        +{additions}
      </Text>
      <Text type="code" size="xsm" xstyle={styles.error}>
        −{deletions}
      </Text>
    </HStack>
  );
}
