import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { ChevronRight, Lock } from "lucide-react";
import { PhoneNote } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";
import { phoneRow } from "./phoneRowStyles";

const styles = stylex.create({
  row: { minWidth: 0 },
  // The row's name gives way before what it leads to does.
  more: { flexShrink: 0 },
});

/** "This phone can only read. Give it …": what's so, and what to do about it. */
function split(reason: string): [string, string | undefined] {
  const at = reason.indexOf(". ");
  return at < 0
    ? [reason, undefined]
    : [reason.slice(0, at), reason.slice(at + 2)];
}

// Why something can't be done from this phone, on one line where the buttons
// for it would be. What to do about it is a tap away.
export function AccessLine({
  reason,
  isOpen,
  onOpenChange,
}: {
  reason: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const [what, how] = split(reason);
  if (!how) {
    return (
      <HStack align="center" xstyle={[phoneRow.base, styles.row]}>
        <Icon icon={Lock} size="md" color="secondary" />
        <Text type="supporting" color="secondary" maxLines={2}>
          {what}
        </Text>
      </HStack>
    );
  }
  return (
    <>
      <Item
        xstyle={phoneRow.base}
        startContent={<Icon icon={Lock} size="md" color="secondary" />}
        label={what}
        labelLines={1}
        endContent={
          <HStack gap={1} align="center" xstyle={styles.more}>
            <Text type="supporting" color="secondary" textWrap="nowrap">
              What to do
            </Text>
            <Icon icon={ChevronRight} size="md" color="secondary" />
          </HStack>
        }
        aria-haspopup="dialog"
        onClick={() => onOpenChange(true)}
      />
      <PhoneSheet
        isOpen={isOpen}
        onClose={() => onOpenChange(false)}
        title={what}
      >
        <PhoneNote>{how}</PhoneNote>
        <SheetForm>
          <Button
            variant="secondary"
            size="lg"
            width="100%"
            label="Done"
            onClick={() => onOpenChange(false)}
          />
        </SheetForm>
      </PhoneSheet>
    </>
  );
}
