import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import PlanView from "./PlanView";
import { PLAN_TEXT as text } from "./storyFixtures";

const meta = {
  title: "Thread/PlanView",
  component: PlanView,
  args: {
    proposal: { planId: "plan", text, approval: "pending" },
    requestId: "story-request",
    onAnswer: fn(),
    onAnswered: fn(),
  },
  decorators: [
    (Story) => (
      <VStack width={380} height={640}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof PlanView>;

export default meta;
type Story = StoryObj<typeof meta>;

// 3 opens the feedback field, Esc goes back, Enter sends it.
export const WaitingForApproval: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Waiting for your approval")).toBeVisible();
    await waitFor(async () => {
      await userEvent.keyboard("3");
      await expect(canvas.getByLabelText("Feedback")).toHaveFocus();
    });
    await userEvent.keyboard("Keep the prompt too");
    await userEvent.keyboard("{Enter}");
    await expect(args.onAnswer).toHaveBeenCalledWith(
      false,
      "Keep the prompt too",
    );
    await expect(args.onAnswered).toHaveBeenCalled();
  },
};

export const Approved: Story = {
  args: {
    proposal: { planId: "plan", text, approval: "approved" },
    requestId: null,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Approved")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /Approve/ })).toBeNull();
  },
};

export const Rejected: Story = {
  args: {
    proposal: { planId: "plan", text, approval: "rejected" },
    requestId: null,
  },
};

export const NoPlanYet: Story = {
  args: { proposal: null, requestId: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No plan yet")).toBeVisible();
  },
};
