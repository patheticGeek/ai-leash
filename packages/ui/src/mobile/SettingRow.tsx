import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { phoneRow } from "./phoneRowStyles";

const styles = stylex.create({
  text: { minWidth: 0 },
  end: { flexShrink: 0 },
});

// Something of the settings, with what's done about it at its end. The row
// itself does nothing: `PhoneRows` are for those that do.
export function SettingRow({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description?: string;
  icon: IconType;
  children?: ReactNode;
}) {
  return (
    <HStack
      align="center"
      xstyle={[phoneRow.base, !!description && phoneRow.tall]}
    >
      <Icon icon={icon} size="lg" color="secondary" />
      <StackItem size="fill" xstyle={styles.text}>
        <VStack>
          <Text maxLines={1}>{title}</Text>
          {description && (
            <Text type="supporting" color="secondary">
              {description}
            </Text>
          )}
        </VStack>
      </StackItem>
      <StackItem xstyle={styles.end}>{children}</StackItem>
    </HStack>
  );
}
