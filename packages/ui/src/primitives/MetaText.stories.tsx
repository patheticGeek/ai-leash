import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { expect } from "storybook/test";
import MetaText from "./MetaText";

const styles = stylex.create({
  narrow: { width: "14rem" },
  title: { minWidth: 0 },
});

const meta = {
  title: "UI/MetaText",
  component: MetaText,
  args: { children: "1h 24m" },
} satisfies Meta<typeof MetaText>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("1h 24m")).toBeVisible();
  },
};

// In a narrow row beside a long title: the title truncates, the time stays
// on one line.
export const BesideLongTitle: Story = {
  render: (args) => (
    <HStack gap={2} vAlign="center" xstyle={styles.narrow}>
      <Text maxLines={1} xstyle={styles.title}>
        Audit the whole desktop frontend for text that wraps badly
      </Text>
      <MetaText {...args} />
    </HStack>
  ),
};
