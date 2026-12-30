import type { ThreadPickPatch } from "@ai-leash/core/types";
import type { ThreadDefaultKind } from "@ai-leash/core/workspace";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, within } from "storybook/test";
import {
  ComputerAgentsScreen,
  type ComputerAgentsScreenProps,
} from "./ComputerAgentsScreen";
import {
  computerPage,
  listedAgents,
  models,
  phone,
  rowOf,
  threadDefaults,
  useSheets,
} from "./storyFixtures";

const offered = models.map((agent) => ({
  ...agent,
  isExternal: true,
  effort:
    agent.id === "claude"
      ? { current: "high", options: [{ value: "high", name: "High" }] }
      : undefined,
}));

const meta = {
  title: "Mobile/ComputerAgentsScreen",
  component: ComputerAgentsScreen,
  args: {
    ...computerPage,
    agents: listedAgents,
    agentsError: null,
    onRetryAgents: fn(),
    offered,
    defaultAgent: "claude",
    threadDefaults,
    onOpenAgent: fn(),
    onMakeDefault: fn(),
    onThreadDefaultChange: fn(),
    sheet: null,
    onSheetChange: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof ComputerAgentsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

/** As the app has it: a pick is what shows. */
function WithPicks(props: ComputerAgentsScreenProps) {
  const [sheet, onSheetChange] = useSheets(props.sheet, props.onSheetChange);
  const [defaults, setDefaults] = useState(props.threadDefaults);
  const change = (kind: ThreadDefaultKind, patch: ThreadPickPatch) => {
    props.onThreadDefaultChange(kind, patch);
    setDefaults(
      (all) =>
        all && {
          ...all,
          [kind]: Object.fromEntries(
            Object.entries({ ...all[kind], ...patch }).filter(
              ([, value]) => value !== null,
            ),
          ),
        },
    );
  };
  return (
    <ComputerAgentsScreen
      {...props}
      threadDefaults={defaults}
      onThreadDefaultChange={change}
      sheet={sheet}
      onSheetChange={onSheetChange}
    />
  );
}

const sheetNamed = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));

// Grouped as on the desktop, each with only why it can't answer.
export const List: Story = {
  play: async ({ args, canvas, userEvent }) => {
    for (const name of [
      "Built-in agents",
      "External agents (ACP)",
      "Native agents",
    ]) {
      await expect(canvas.getByRole("listbox", { name })).toBeVisible();
    }
    await expect(rowOf(canvas, "Claude Code")).toHaveTextContent("Default");
    await expect(rowOf(canvas, "Old server")).toHaveTextContent("Turned off");
    await expect(rowOf(canvas, "GitHub Copilot")).toHaveTextContent(
      "Install the Copilot CLI to use it",
    );
    await userEvent.click(rowOf(canvas, "Local Ollama"));
    await expect(args.onOpenAgent).toHaveBeenCalledWith("ollama");
  },
};

export const DefaultAgent: Story = {
  render: (args) => <WithPicks {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(rowOf(canvas, "Default agent"));
    const sheet = await sheetNamed("Default agent");
    // Only those that can answer.
    await expect(sheet.queryByText("Old server")).toBeNull();
    await expect(sheet.queryByText("GitHub Copilot")).toBeNull();
    await userEvent.click(rowOf(sheet, "Codex"));
    await expect(args.onMakeDefault).toHaveBeenCalledWith("codex");
  },
};

export const ThreadTypeModel: Story = {
  render: (args) => <WithPicks {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      rowOf(
        canvas,
        "Side thread: Claude Code's default · Default effort · Ask first",
      ),
    );
    const sheet = await sheetNamed("Side thread");
    await expect(
      sheet.getByText("Uses the default agent, with its own default model."),
    ).toBeVisible();
    await userEvent.click(rowOf(sheet, "Model: Claude Code's default"));
    const page = await sheetNamed("Model");
    await userEvent.type(page.getByLabelText("Search models"), "sonn");
    await userEvent.click(rowOf(page, "Sonnet"));
    await expect(args.onThreadDefaultChange).toHaveBeenCalledWith(
      "sideThreads",
      { agent: "claude", model: "sonnet", effort: null, mode: null },
    );
    const after = await sheetNamed("Side thread");
    await userEvent.click(rowOf(after, "Effort: Default effort"));
    await userEvent.click(rowOf(await sheetNamed("Effort"), "High"));
    await expect(args.onThreadDefaultChange).toHaveBeenLastCalledWith(
      "sideThreads",
      { effort: "high" },
    );
  },
};

export const ThreadTypePermission: Story = {
  render: (args) => <WithPicks {...args} />,
  args: { sheet: "taskThreads" },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetNamed("Task and other threads");
    await userEvent.click(rowOf(sheet, "Permission: Full access"));
    const page = await sheetNamed("Permission");
    await userEvent.click(rowOf(page, "Auto-review"));
    await expect(args.onThreadDefaultChange).toHaveBeenCalledWith(
      "taskThreads",
      { permission: "auto_review" },
    );
  },
};

// It can look. Nothing opens to change.
export const ReadOnly: Story = {
  args: {
    cannotWrite:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^This phone can only read/)).toBeVisible();
    await expect(rowOf(canvas, "Default agent")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(rowOf(canvas, "Claude Code")).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};

export const Failed: Story = {
  args: { agents: null, agentsError: "the computer didn't answer" },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetryAgents).toHaveBeenCalled();
  },
};
