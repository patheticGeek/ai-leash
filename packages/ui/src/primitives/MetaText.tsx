import { Text, type TextProps } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";

// Short metadata beside variable text in a row: a duration ("1h 24m"), a
// time, a count ("12 files", "2 of 5"), a figure. It stays on one line at
// its own width: it never wraps at its space and never shrinks, so the
// title beside it is what gives way (give that `minWidth: 0` and
// `maxLines={1}`, or put it in a `StackItem size="fill"`). A plain `Text`
// in a flex row shrinks along with a long neighbour and then wraps, which
// is how "1h 24m" ended up as "1h" over "24m". Supporting type with
// tabular numbers by default, so a ticking timer doesn't jiggle.

const styles = stylex.create({
  meta: { flexShrink: 0 },
});

export type MetaTextProps = Omit<TextProps, "textWrap" | "maxLines">;

export default function MetaText({
  type = "supporting",
  hasTabularNumbers = true,
  xstyle,
  ...props
}: MetaTextProps) {
  return (
    <Text
      {...props}
      type={type}
      hasTabularNumbers={hasTabularNumbers}
      textWrap="nowrap"
      xstyle={[styles.meta, xstyle]}
    />
  );
}
