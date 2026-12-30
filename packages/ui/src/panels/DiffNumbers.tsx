import type { DiffRow } from "@ai-leash/core/workspace";
import { VStack } from "@astryxdesign/core/Stack";
import {
  colorVars,
  spacingVars,
  typeScaleVars,
  typographyVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";

const styles = stylex.create({
  // Stays put while the code beside it scrolls sideways.
  column: (digits: number) => ({
    position: "sticky",
    insetInlineStart: 0,
    zIndex: 1,
    flexShrink: 0,
    width: `max(2.75rem, calc(${digits}ch + 1rem))`,
  }),
  // In step with `CodeBlock`'s small size: its padding, font and line height.
  numbers: {
    paddingBlock: spacingVars["--spacing-3"],
    backgroundColor: colorVars["--color-background-surface"],
    color: colorVars["--color-text-secondary"],
    fontFamily: typographyVars["--font-family-code"],
    fontSize: typeScaleVars["--text-supporting-size"],
    lineHeight: typeScaleVars["--text-code-leading"],
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  number: {
    height: "1lh",
    paddingInlineEnd: spacingVars["--spacing-2"],
    textAlign: "end",
  },
  pickable: { cursor: "pointer" },
  added: {
    backgroundColor: "var(--color-syntax-added)",
    color: "var(--color-syntax-added-marker)",
  },
  removed: {
    backgroundColor: "var(--color-syntax-removed)",
    color: "var(--color-syntax-removed-marker)",
  },
  context: {},
  note: {},
  // Its margins are how far it stays from what covers the screen's edges: the
  // file's name, and the sheet a comment on it is written in.
  picked: {
    backgroundColor: colorVars["--color-accent-muted"],
    scrollMarginBlockStart: "5rem",
    scrollMarginBlockEnd: "22rem",
  },
});

// The line numbers beside a block of a diff's rows, on the phone: a removed
// line's is the old file's, any other's the current one's.
export function DiffNumbers({
  rows,
  first,
  end,
  picked,
  isPickable,
}: {
  rows: readonly DiffRow[];
  // Which of them, `end` not included.
  first: number;
  end: number;
  picked: ReadonlySet<number>;
  isPickable: boolean;
}) {
  const highest = rows.reduce(
    (max, { oldLine = 0, newLine = 0 }) => Math.max(max, oldLine, newLine),
    0,
  );
  return (
    <VStack
      gap={0}
      xstyle={[
        styles.numbers,
        styles.column(String(highest).length),
        isPickable && styles.pickable,
      ]}
    >
      {Array.from({ length: end - first }, (_, i) => first + i).map((at) => {
        const { kind, newLine, oldLine } = rows[at];
        return (
          <VStack
            key={at}
            data-diff-row={at}
            xstyle={[
              styles.number,
              styles[kind],
              picked.has(at) && styles.picked,
            ]}
          >
            {newLine ?? oldLine}
          </VStack>
        );
      })}
    </VStack>
  );
}
