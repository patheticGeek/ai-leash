import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";

const styles = stylex.create({
  counts: { flexShrink: 0 },
  added: { color: colorVars["--color-text-green"] },
  removed: { color: colorVars["--color-text-red"] },
});

// How many lines came and went, at the end of a row.
export function DiffCounts({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  return (
    <HStack gap={2} xstyle={styles.counts}>
      {additions > 0 && (
        <Text type="supporting" hasTabularNumbers xstyle={styles.added}>
          {`+${additions}`}
        </Text>
      )}
      {deletions > 0 && (
        <Text type="supporting" hasTabularNumbers xstyle={styles.removed}>
          {`−${deletions}`}
        </Text>
      )}
    </HStack>
  );
}
