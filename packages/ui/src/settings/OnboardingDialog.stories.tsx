import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import { OnboardingDialog } from "./OnboardingDialog";

const meta = {
  title: "Settings/OnboardingDialog",
  component: OnboardingDialog,
  args: {
    isOpen: true,
    hasAgent: true,
    isLoadingModels: false,
    renderAgents: (onDirtyChange) => (
      <Button label="Type in a form" onClick={() => onDirtyChange(true)} />
    ),
    threadDefaults: <Text>Defaults for new threads</Text>,
    threadBehaviour: <Text>How threads behave</Text>,
    onTry: fn(),
    onFinish: fn(),
  },
} satisfies Meta<typeof OnboardingDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Steps: Story = {
  play: async ({ userEvent, args }) => {
    const next = await screen.findByRole("button", { name: "Next" });
    next.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await screen.findByText("How threads behave"),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Enter}");
    await expect(args.onFinish).toHaveBeenCalledTimes(1);
  },
};

// Moving on would lose an agent form's input, so Next waits for it.
export const UnsavedAgent: Story = {
  play: async ({ userEvent }) => {
    const form = await screen.findByRole("button", { name: "Type in a form" });
    form.focus();
    await userEvent.keyboard("{Enter}");
    await expect(screen.getByRole("button", { name: "Next" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};
