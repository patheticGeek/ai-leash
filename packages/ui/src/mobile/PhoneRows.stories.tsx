import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Folder, GitBranch, Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";
import { expect, fn, within } from "storybook/test";
import { PhoneFacts } from "./PhoneFacts";
import {
  PhoneDivider,
  PhoneNote,
  PhoneRows,
  PhoneSection,
  RadioRows,
  SwitchRow,
} from "./PhoneRows";
import { phone } from "./storyFixtures";

const onRemove = fn();

const meta = {
  title: "Mobile/PhoneRows",
  component: PhoneRows,
  args: {
    label: "Things",
    onActivate: fn(),
    rows: [
      { id: "open", label: "Open", icon: Folder, hasChevron: true },
      {
        id: "branch",
        label: "Branch: main",
        title: "Branch",
        description: "main",
        icon: GitBranch,
        hasChevron: true,
      },
      {
        id: "project",
        label: "Project: studio",
        caption: "Project",
        title: "studio",
        icon: Folder,
        value: "A value that's too long for the room there is",
      },
      { id: "off", label: "Rename", icon: Pencil, isDisabled: true },
      {
        id: "queued",
        label: "Run the tests",
        buttons: [{ label: "Remove", icon: X, onClick: onRemove }],
      },
      {
        id: "delete",
        label: "Delete",
        icon: Trash2,
        isDestructive: true,
      },
    ],
  },
  decorators: [phone],
} satisfies Meta<typeof PhoneRows>;

export default meta;
type Story = StoryObj<typeof meta>;

// One tab stop for all of them, and their buttons are none.
export const Rows: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const rows = canvas.getAllByRole("option");
    await expect(rows).toHaveLength(6);
    await userEvent.tab();
    await expect(rows[0]).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onActivate).toHaveBeenLastCalledWith("open");
    await userEvent.keyboard("{End}{Enter}");
    await expect(args.onActivate).toHaveBeenLastCalledWith("delete");
    await expect(rows[3]).toHaveAttribute("aria-disabled", "true");

    const remove = canvas.getByRole("button", { name: "Remove" });
    await expect(remove).toHaveAttribute("tabindex", "-1");
    await userEvent.click(remove);
    await expect(onRemove).toHaveBeenCalledTimes(1);
    // Not the row's own.
    await expect(args.onActivate).toHaveBeenCalledTimes(2);
  },
};

// What belongs to a row is under it, and ← goes back to it.
export const Tree: Story = {
  args: {
    isTree: true,
    rows: [
      { id: "a", label: "Audit the sign-up flow" },
      { id: "b", label: "Dev server", parentId: "a" },
      { id: "c", label: "Storybook" },
    ],
  },
  play: async ({ canvas, userEvent }) => {
    const rows = canvas.getAllByRole("treeitem");
    await expect(
      rows.map((row) =>
        ["aria-level", "aria-posinset", "aria-setsize"].map((name) =>
          row.getAttribute(name),
        ),
      ),
    ).toEqual([
      ["1", "1", "2"],
      ["2", "1", "1"],
      ["1", "2", "2"],
    ]);
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect(rows[1]).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect(rows[0]).toHaveFocus();
  },
};

function Picking() {
  const [effort, setEffort] = useState("high");
  const [isOn, setIsOn] = useState(false);
  return (
    <VStack>
      <PhoneSection title="Effort">
        <PhoneNote>How much work goes into an answer.</PhoneNote>
        <RadioRows
          label="Effort"
          value={effort}
          onChange={setEffort}
          rows={[
            { value: "low", name: "Low" },
            { value: "high", name: "High", description: "The default" },
          ]}
        />
      </PhoneSection>
      <PhoneDivider />
      <SwitchRow
        label="Open its thread after starting"
        value={isOn}
        onChange={setIsOn}
      />
    </VStack>
  );
}

// What's picked is said, too, not only shown by its radio.
export const PickingOne: Story = {
  render: () => <Picking />,
  play: async ({ canvas, userEvent }) => {
    const [low, high] = canvas.getAllByRole("option");
    await expect(high).toHaveAttribute("aria-selected", "true");
    await expect(low).not.toHaveAttribute("aria-selected", "true");
    high.focus();
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await expect(low).toHaveAttribute("aria-selected", "true");
    const toggle = canvas.getByRole("switch");
    await userEvent.click(toggle);
    await expect(toggle).toBeChecked();
  },
};

// What there's only to read.
export const Facts: Story = {
  render: () => (
    <PhoneFacts
      label="Runs with"
      facts={[
        { name: "Model", value: "Opus" },
        { name: "Effort" },
        {
          name: "Branch",
          value: "task/12-a-branch-with-quite-a-long-name-for-one-line",
          copyText: "task/12",
        },
      ]}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    const facts = canvas.getAllByRole("listitem");
    // One that isn't known has no row.
    await expect(facts).toHaveLength(2);
    await expect(within(facts[0]).queryByRole("button")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Copy branch" }));
    await expect(
      await canvas.findByRole("button", { name: "Copied" }),
    ).toBeVisible();
  },
};
