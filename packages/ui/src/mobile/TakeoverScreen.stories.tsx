import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import {
  connection,
  permission,
  phone,
  projects,
  question,
  threads,
} from "./storyFixtures";
import { TakeoverScreen } from "./TakeoverScreen";

const meta = {
  title: "Mobile/TakeoverScreen",
  component: TakeoverScreen,
  args: {
    connection,
    projects,
    threads,
    prompts: [permission, question],
    onAnswerPermission: fn(),
    onAnswerQuestion: fn(),
    onDismiss: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof TakeoverScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The buttons take no tap until the prompt has been up for a moment.
export const Permission: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Task 12: Speed up the checkout page"),
    ).toBeVisible();
    await expect(canvas.getByText("1 of 2 · studio-laptop")).toBeVisible();
    const allow = canvas.getByRole("button", { name: "Allow once" });
    await userEvent.click(allow);
    await expect(args.onAnswerPermission).not.toHaveBeenCalled();
    await waitFor(async () => {
      await userEvent.click(allow);
      await expect(args.onAnswerPermission).toHaveBeenCalledWith(
        "permission",
        true,
      );
    });
    await userEvent.click(canvas.getByRole("button", { name: "Not now" }));
    await expect(args.onDismiss).toHaveBeenCalled();
  },
};

// A newer desktop has a kind of request this app doesn't know: it says what
// it wants, so it can still be answered.
export const NewKindOfPermission: Story = {
  args: {
    prompts: [
      {
        kind: "permission",
        request: { ...permission.request, kind: "network" } as never,
      },
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Wants permission")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Allow once" }),
    ).toBeVisible();
  },
};

export const Question: Story = {
  args: { prompts: [question] },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Over the gallery"));
    const submit = canvas.getByRole("button", { name: "Submit" });
    await waitFor(async () => {
      await userEvent.click(submit);
      await expect(args.onAnswerQuestion).toHaveBeenCalledWith("question", {
        action: "accept",
        content: { place: "overlay" },
      });
    });
  },
};
