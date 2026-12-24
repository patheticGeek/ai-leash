import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import QuestionOptions, { type QuestionOptionsProps } from "./QuestionOptions";

function Controlled({
  onPick,
  picked: initial,
  ...props
}: QuestionOptionsProps) {
  const [picked, setPicked] = useState(initial);
  return (
    <VStack width={440} maxWidth="calc(100vw - 80px)">
      <QuestionOptions
        {...props}
        picked={picked}
        onPick={(index) => {
          onPick(index);
          setPicked((prev) =>
            !props.isMultiple
              ? [index]
              : prev.includes(index)
                ? prev.filter((i) => i !== index)
                : [...prev, index],
          );
        }}
      />
    </VStack>
  );
}

const meta = {
  title: "Thread/QuestionOptions",
  component: QuestionOptions,
  args: {
    label: "Which chart should the summary open on?",
    choices: [
      {
        value: "bars",
        title: "Bars",
        description: "Easy to compare one week to the next.",
      },
      {
        value: "line",
        title: "Line",
        description: "Shows a trend over many weeks.\nNeeds at least three.",
      },
      { value: "table", title: "Table" },
    ],
    isMultiple: false,
    picked: [],
    onPick: fn(),
  },
  render: (args) => <Controlled {...args} />,
} satisfies Meta<typeof QuestionOptions>;

export default meta;
type Story = StoryObj<typeof meta>;

// One tab stop. The arrows pick, round both ends; Enter is left to the prompt.
export const OneOf: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const [bars, line, table] = canvas.getAllByRole("option");
    await userEvent.tab();
    await expect(bars).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onPick).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowUp}");
    await expect(table).toHaveFocus();
    await expect(table).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Home}{ArrowDown}");
    await expect(line).toHaveFocus();
    await expect(line).toHaveAttribute("aria-selected", "true");
    // The tab stop follows the pick.
    await userEvent.tab();
    await userEvent.tab({ shift: true });
    await expect(line).toHaveFocus();
  },
};

// The arrows only move; Space ticks.
export const SeveralOf: Story = {
  args: {
    label: "Which charts should the summary have?",
    isMultiple: true,
    picked: [2],
  },
  play: async ({ canvas, userEvent }) => {
    const [bars, line, table] = canvas.getAllByRole("option");
    await expect(table).toBeChecked();
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect(line).toHaveFocus();
    await expect(line).not.toBeChecked();
    await userEvent.keyboard(" ");
    await expect(line).toBeChecked();
    await expect(bars).not.toBeChecked();
    await expect(table).toBeChecked();
  },
};
