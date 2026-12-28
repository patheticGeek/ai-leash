import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { ComputerAgentScreen } from "./ComputerAgentScreen";
import { computerPage, listedAgents, phone } from "./storyFixtures";

const agent = (id: string) => listedAgents.find((a) => a.id === id) ?? null;

const meta = {
  title: "Mobile/ComputerAgentScreen",
  component: ComputerAgentScreen,
  args: {
    ...computerPage,
    agent: agent("ollama"),
    isDefault: false,
    onMakeDefault: fn(),
    onCheck: fn(async () => ({ message: "Could not reach Ollama." })),
  },
  decorators: [phone],
} satisfies Meta<typeof ComputerAgentScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const MakeDefaultAndCheck: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Make default" }));
    await expect(args.onMakeDefault).toHaveBeenCalledWith("ollama");
    await userEvent.click(canvas.getByRole("button", { name: "Check" }));
    await expect(args.onCheck).toHaveBeenCalledWith("ollama");
    await expect(
      await canvas.findByText("Could not reach Ollama."),
    ).toBeVisible();
  },
};

// It can still check.
export const ReadOnly: Story = {
  args: {
    cannotWrite:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("button", { name: "Make default" }),
    ).toBeNull();
    await expect(canvas.getByRole("button", { name: "Check" })).toBeEnabled();
  },
};

export const TheDefault: Story = {
  args: { agent: agent("claude"), isDefault: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Default")).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Make default" }),
    ).toBeNull();
  },
};

export const Unavailable: Story = {
  args: { agent: agent("copilot") },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Install the Copilot CLI to use it"),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Make default" }),
    ).toBeNull();
  },
};

export const Deleted: Story = {
  args: { agent: null, isGone: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("This agent was deleted.")).toBeVisible();
  },
};
