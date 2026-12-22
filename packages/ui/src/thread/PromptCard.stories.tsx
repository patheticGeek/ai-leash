import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ShieldAlert } from "lucide-react";
import { expect, fn, waitFor } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import PromptCard, { ButtonKbd } from "./PromptCard";
import { NOW } from "./storyFixtures";

let time = NOW;
const host = createStaticUiHost({ now: () => time });

const meta = {
  title: "Thread/PromptCard",
  component: PromptCard,
  args: {
    promptId: "card",
    icon: ShieldAlert,
    label: "Permission request",
    heading: "Wants to run a command",
    announcement: "The agent needs approval.",
    optionCount: 1,
    onKeyAction: fn(),
    children: <Text>pnpm test</Text>,
    actions: (
      <Button
        variant="primary"
        size="sm"
        label="Allow once"
        endContent={<ButtonKbd keys="enter" />}
      />
    ),
  },
  decorators: [
    (Story) => (
      <UiHostProvider host={host}>
        <VStack width={560}>
          <Story />
        </VStack>
      </UiHostProvider>
    ),
  ],
} satisfies Meta<typeof PromptCard>;

export default meta;
type Story = StoryObj<typeof meta>;

// It focuses itself, its waiting time follows the host's clock, and its
// keys reach `onKeyAction`.
export const Waiting: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.keyboard("{Escape}");
    await expect(args.onKeyAction).toHaveBeenCalledWith({ type: "refuse" });
    time += 65_000;
    await waitFor(() => expect(canvas.getByText(/1m 5s/)).toBeVisible(), {
      timeout: 2500,
    });
  },
};
