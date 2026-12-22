// The settings-dialog template's row idiom, shared by every panel: a muted
// `SettingsCard` (padding 0, subtle dividers) holding `SettingsRow`s — icon,
// title, description, a control in a fixed column, and an optional full-width
// detail under it. Copied from the template; the row stacks once the panel is
// 480px wide or less (`settingsPanel` is the container).

import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { HStack, Stack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Children, type ReactNode } from "react";
import { settingAnchorId } from "./settingsLayout";

/** Width of a row's control column (selectors, text inputs). */
export const CONTROL_WIDTH = 192;

const ROW_STACK = "@container settings-panel (max-width: 480px)";

const row = stylex.create({
  line: {
    display: "flex",
    flexDirection: { default: "row", [ROW_STACK]: "column" },
    alignItems: { default: "center", [ROW_STACK]: "stretch" },
    gap: {
      default: spacingVars["--spacing-3"],
      [ROW_STACK]: spacingVars["--spacing-2"],
    },
  },
  textColumn: { maxWidth: { default: 420, [ROW_STACK]: "none" } },
  control: { flexShrink: 0 },
});

export function SettingsCard({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  const rows = Children.toArray(children);
  return (
    <VStack gap={1.5} id={title != null ? settingAnchorId(title) : undefined}>
      {title != null && (
        <Text type="supporting" weight="semibold" color="secondary">
          {title}
        </Text>
      )}
      <Card padding={0} width="100%" variant="muted">
        <VStack as="ul" role="list" gap={0}>
          {rows.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are static per render
            <VStack key={i} as="li" gap={0}>
              {i > 0 && <Divider variant="subtle" />}
              {r}
            </VStack>
          ))}
        </VStack>
      </Card>
    </VStack>
  );
}

export function SettingsRow({
  title,
  titleAccessory,
  description,
  icon,
  control,
  detail,
  isDisabled = false,
}: {
  title: string;
  titleAccessory?: ReactNode;
  description?: ReactNode;
  icon: IconType;
  control?: ReactNode;
  detail?: ReactNode;
  // Greyed out: what it sets can't take effect here (e.g. an agent that
  // isn't installed); the description says why.
  isDisabled?: boolean;
}) {
  const titleColor = isDisabled ? "disabled" : undefined;
  return (
    <VStack padding={4} gap={2} id={settingAnchorId(title)}>
      <Stack xstyle={row.line}>
        <StackItem size="fill">
          <HStack gap={2} align="start">
            <VStack paddingBlockStart={0.5}>
              <Icon
                icon={icon}
                size="sm"
                color={isDisabled ? "disabled" : "secondary"}
              />
            </VStack>
            <VStack gap={0.5} xstyle={row.textColumn}>
              {titleAccessory == null ? (
                <Text type="label" color={titleColor}>
                  {title}
                </Text>
              ) : (
                <HStack gap={1.5} align="center">
                  <Text type="label" color={titleColor}>
                    {title}
                  </Text>
                  {/* A long title wraps; the badge after it keeps its width. */}
                  <StackItem>{titleAccessory}</StackItem>
                </HStack>
              )}
              {description != null && (
                <Text type="supporting" color="secondary">
                  {description}
                </Text>
              )}
            </VStack>
          </HStack>
        </StackItem>
        {control != null && <VStack xstyle={row.control}>{control}</VStack>}
      </Stack>
      {detail}
    </VStack>
  );
}
