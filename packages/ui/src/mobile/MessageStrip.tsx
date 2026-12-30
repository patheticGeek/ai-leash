import { Icon, type IconColor, type IconType } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ChevronRight } from "lucide-react";
import { phoneSizes } from "./phone.stylex";

/** Something that waits by the message box, told on one line. */
export interface StripPart<Id extends string = string> {
  // The sheet that has the rest.
  id: Id;
  icon: IconType;
  iconColor?: IconColor;
  label: string;
  // What's cut first.
  detail?: string;
}

const styles = stylex.create({
  strip: {
    borderBlockEndWidth: borderVars["--border-width"],
    borderBlockEndStyle: "solid",
    borderBlockEndColor: colorVars["--color-border"],
  },
  part: { minWidth: 0 },
  row: {
    minHeight: phoneSizes.touch,
    paddingInline: spacingVars["--spacing-3"],
    paddingBlock: 0,
    borderRadius: 0,
  },
});

// What waits by the message box: one row at the top of it, that two of them
// halve. A third has a row of its own.
export function MessageStrip<Id extends string>({
  parts,
  onOpen,
}: {
  parts: readonly StripPart<Id>[];
  onOpen: (id: Id) => void;
}) {
  const [first, second, ...rest] = parts;
  if (!first) return null;
  return (
    <>
      <HStack xstyle={styles.strip}>
        {[first, second].map(
          (part) =>
            part && (
              <StackItem key={part.id} size="fill" xstyle={styles.part}>
                <Item
                  xstyle={styles.row}
                  layout="inline"
                  startContent={
                    <Icon
                      icon={part.icon}
                      size="md"
                      color={part.iconColor ?? "secondary"}
                    />
                  }
                  label={part.label}
                  labelLines={1}
                  // Half a row has no room for more.
                  description={second ? undefined : part.detail}
                  descriptionLines={1}
                  endContent={
                    <Icon icon={ChevronRight} size="sm" color="secondary" />
                  }
                  onClick={() => onOpen(part.id)}
                />
              </StackItem>
            ),
        )}
      </HStack>
      {rest.length > 0 && <MessageStrip parts={rest} onOpen={onOpen} />}
    </>
  );
}
