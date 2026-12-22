import { HStack } from "@astryxdesign/core/HStack";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";

const styles = stylex.create({
  // With secondary text after it, the label keeps its width up to a share
  // of the row and the secondary text takes (and truncates in) the rest;
  // alone, the label takes the row — as in the palette.
  label: { flexShrink: 0, maxWidth: "60%" },
  labelFill: { flex: 1, minWidth: 0 },
  detail: { flex: 1, minWidth: 0 },
  end: { flexShrink: 0 },
});

// One row's content, shared by the composer's menus and the "/help" banner
// (the command palette's row): icon (if any), label in primary text, muted secondary
// text, then an optional end slot (a hint or `Kbd`). `isWrapping` lets the
// secondary text wrap instead of truncating, for rows meant to be read (the
// help list).
export default function MenuRow({
  icon,
  label,
  detail,
  end,
  isWrapping = false,
}: {
  icon?: IconType;
  label: ReactNode;
  detail?: ReactNode;
  end?: ReactNode;
  isWrapping?: boolean;
}) {
  return (
    <HStack gap={2} align={isWrapping ? "start" : "center"} width="100%">
      {icon && <Icon icon={icon} size="sm" color="secondary" />}
      <Text maxLines={1} xstyle={detail ? styles.label : styles.labelFill}>
        {label}
      </Text>
      {detail && (
        <Text
          type="supporting"
          size="xsm"
          color="secondary"
          maxLines={isWrapping ? 0 : 1}
          xstyle={styles.detail}
        >
          {detail}
        </Text>
      )}
      {end != null && (
        <Text
          type="supporting"
          size="xsm"
          color="secondary"
          maxLines={1}
          xstyle={styles.end}
        >
          {end}
        </Text>
      )}
    </HStack>
  );
}
