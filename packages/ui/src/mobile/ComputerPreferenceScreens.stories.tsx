import type { PickedWorktrees } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import {
  ComputerEditorScreen,
  ComputerFilesScreen,
  ComputerThreadsScreen,
} from "./ComputerPreferenceScreens";
import { computerPage, phone } from "./storyFixtures";

const onResumeChange = fn();
const onWorktreesChange = fn();
const onCommandChange = fn();

const meta = {
  title: "Mobile/ComputerPreferenceScreens",
  component: ComputerFilesScreen,
  args: {
    ...computerPage,
    watcherExclude: ["**/node_modules/**"],
    onSave: fn(async () => {}),
  },
  decorators: [phone],
} satisfies Meta<typeof ComputerFilesScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

function Threads() {
  const [on, setOn] = useState(false);
  const [worktrees, setWorktrees] = useState<PickedWorktrees>("ask");
  return (
    <ComputerThreadsScreen
      {...computerPage}
      autoResumeOnLimit={on}
      pickedWorktrees={worktrees}
      onPickedWorktreesChange={(next) => {
        onWorktreesChange(next);
        setWorktrees(next);
      }}
      onChange={(next) => {
        onResumeChange(next);
        setOn(next);
      }}
    />
  );
}

export const UsageLimits: Story = {
  render: () => <Threads />,
  play: async ({ canvas, userEvent }) => {
    const resume = canvas.getByRole("switch", {
      name: /^Resume automatically/,
    });
    await userEvent.click(resume);
    await expect(onResumeChange).toHaveBeenCalledWith(true);
    await expect(resume).toBeChecked();
    await userEvent.click(
      canvas.getByRole("option", { name: "Remove worktree" }),
    );
    await expect(onWorktreesChange).toHaveBeenCalledWith("remove");
  },
};

export const ExternalEditor: Story = {
  render: () => (
    <ComputerEditorScreen
      {...computerPage}
      ideCommand="code"
      onChange={onCommandChange}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    const command = canvas.getByLabelText("Command");
    await userEvent.clear(command);
    await userEvent.type(command, "zed");
    await expect(onCommandChange).toHaveBeenLastCalledWith("zed");
    await expect(command).toHaveValue("zed");
  },
};

// Saved when the field is left, as on the desktop.
export const Files: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const excluded = canvas.getByLabelText("Excluded from watching");
    await userEvent.type(excluded, "{Enter}**/dist/**");
    await expect(args.onSave).not.toHaveBeenCalled();
    await userEvent.tab();
    await waitFor(() =>
      expect(args.onSave).toHaveBeenCalledWith([
        "**/node_modules/**",
        "**/dist/**",
      ]),
    );
  },
};

export const ReadOnly: Story = {
  args: {
    cannotWrite:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByLabelText("Excluded from watching"),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(canvas.getByRole("button", { name: "Reset" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};
