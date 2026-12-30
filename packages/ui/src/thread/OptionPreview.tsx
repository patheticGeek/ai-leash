import { Text } from "@astryxdesign/core/Text";
import {
  borderVars,
  colorVars,
  radiusVars,
  spacingVars,
  typographyVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { CodeBlock, rowFocusStyles } from "../primitives";
import { previewSegments } from "./previewSegments";

// The user's code font size, as `Markdown`'s code has.
const CODE_SIZE = "var(--al-code-size)";

const styles = stylex.create({
  pane: {
    borderWidth: borderVars["--border-width"],
    borderStyle: "solid",
    borderColor: colorVars["--color-border"],
    borderRadius: radiusVars["--radius-element"],
    backgroundColor: colorVars["--color-background-muted"],
    fontFamily: typographyVars["--font-family-code"],
    fontSize: CODE_SIZE,
    lineHeight: 1.35,
    outlineOffset: "-2px",
  },
  // As tall as the longest of the question's previews, so stepping through
  // the options never moves what's around it. The last step of room is a
  // horizontal scrollbar's.
  height: (lines: number) => ({
    height: `calc(${lines} * 1lh + ${spacingVars["--spacing-3"]} * 2 + ${spacingVars["--spacing-2"]})`,
  }),
  // A drawing's columns only line up unwrapped.
  text: { whiteSpace: "pre", width: "max-content" },
  // Box-drawing characters aren't in the app's code font, and a fallback as
  // wide as it is luck. The system's own has them all, so the sides line up;
  // tight enough for them to meet.
  drawing: {
    fontFamily: 'ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace',
    lineHeight: 1.2,
  },
  code: { "--text-supporting-size": CODE_SIZE, paddingBlock: 0 },
});

// Arrows, box drawing, blocks and shapes.
const DRAWING = /[\u2190-\u2bff]/;

// Arrows scroll the preview from inside it, rather than move the pick.
function keepArrows(e: KeyboardEvent) {
  if (e.key.startsWith("Arrow")) e.stopPropagation();
}

// What an option would look like, as the agent drew it: text in the code font,
// its fenced blocks highlighted. Never rendered as Markdown or HTML: it's the
// agent's text, and one with a live block in it (`Markdown`'s ```html and
// ```ui, a shell block's Run) has no place in a question. Scrolls inside
// itself, both ways.
export default function OptionPreview({
  label,
  preview,
  lines,
  xstyle,
}: {
  // The option it's of.
  label: string;
  // Left out: the option has none, though another has.
  preview: string | undefined;
  // The lines of the longest preview it could show.
  lines: number;
  xstyle?: stylex.StyleXStyles;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: preview is a trigger-only dep: another option's starts at its top
  useEffect(() => {
    const pane = ref.current;
    if (pane) {
      pane.scrollTop = 0;
      pane.scrollLeft = 0;
    }
  }, [preview]);
  return (
    <VStack
      ref={ref}
      role="region"
      aria-label={`Preview: ${label}`}
      tabIndex={0}
      onKeyDown={keepArrows}
      isScrollable
      gap={2}
      padding={3}
      xstyle={[rowFocusStyles.ring, styles.pane, styles.height(lines), xstyle]}
    >
      {preview === undefined ? (
        <Text size="sm" color="secondary">
          No preview for this option
        </Text>
      ) : (
        previewSegments(preview).map((segment, i) =>
          segment.isCode ? (
            <CodeBlock
              // biome-ignore lint/suspicious/noArrayIndexKey: a preview is replaced whole
              key={i}
              code={segment.text}
              language={segment.language}
              container="section"
              size="sm"
              hasLanguageLabel={false}
              hasCopyButton={false}
              xstyle={styles.code}
            />
          ) : (
            <Text
              // biome-ignore lint/suspicious/noArrayIndexKey: a preview is replaced whole
              key={i}
              type="inherit"
              display="block"
              xstyle={[
                styles.text,
                DRAWING.test(segment.text) && styles.drawing,
              ]}
            >
              {segment.text}
            </Text>
          ),
        )
      )}
    </VStack>
  );
}
