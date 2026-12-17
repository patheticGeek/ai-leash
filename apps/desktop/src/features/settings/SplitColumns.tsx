import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";

const styles = stylex.create({
  // Equal halves whatever the content: a zero flex basis and no min-width.
  column: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  // Room between the scrolling columns and the dialog's edge or footer.
  columns: { paddingBlockEnd: spacingVars["--spacing-4"] },
});

// Two equal-width columns that scroll on their own, filling the height they're
// given. Used by the first-run setup.
export default function SplitColumns({
  start,
  end,
}: {
  start: ReactNode;
  end: ReactNode;
}) {
  return (
    <HStack gap={8} width="100%" height="100%" xstyle={styles.columns}>
      <StackItem size="fill" isScrollable xstyle={styles.column}>
        {start}
      </StackItem>
      <StackItem size="fill" isScrollable xstyle={styles.column}>
        {end}
      </StackItem>
    </HStack>
  );
}
