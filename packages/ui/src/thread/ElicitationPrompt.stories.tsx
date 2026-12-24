import type { ElicitationRequestPayload } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import ElicitationPrompt from "./ElicitationPrompt";

// Agents' option descriptions run long and carry `\n`: each one shows in
// full, wrapped, its line breaks kept and a blank line as a paragraph gap.
const longDescription =
  "Keep the existing SQLite schema and add a migration that backfills the new column from the old JSON blob. This is the least disruptive path, but the backfill runs on app start and can take a few seconds on a large database.\n\nRisks:\n- the migration can't be undone without a backup\n- older builds won't open the migrated file";

const singleSelect: ElicitationRequestPayload = {
  id: "story-single",
  threadId: "story",
  message:
    "How should I store the new setting?\nThe current schema has no room for it, so something has to change.",
  schema: {
    type: "object",
    title: "Storage approach\n(this decides the migration plan)",
    properties: {
      question_1: {
        type: "string",
        title: "Approach",
        description:
          "Pick one. I'll write the migration and tests for whichever you choose.",
        oneOf: [
          {
            const: "migrate",
            title: "Migrate the existing table",
            description: longDescription,
          },
          {
            const: "new-table",
            title: "Add a separate settings table\n(recommended)",
            description:
              "A new key/value table next to the old one. Nothing existing changes, so it's safe to roll back, at the cost of one more join when loading a thread.",
          },
          {
            const: "file",
            title: "Store it in a JSON file",
            description: "Short one.",
          },
        ],
      },
      question_1_custom: {
        type: "string",
        title: "Other",
        description: "Or describe another approach",
      },
    },
    required: ["question_1"],
  },
};

const multiSelect: ElicitationRequestPayload = {
  id: "story-multi",
  threadId: "story",
  message: "Which checks should run before I open the PR?",
  schema: {
    type: "object",
    properties: {
      checks: {
        type: "array",
        title: "Checks",
        description:
          "Select any number.\nThe slow ones are marked; they run in the background.",
        items: {
          anyOf: [
            {
              const: "tsc",
              title: "Typecheck",
              description: "npx tsc --noEmit\nFast, catches most mistakes.",
            },
            {
              const: "cargo",
              title: "Rust tests (slow)",
              description: longDescription,
            },
          ],
        },
      },
    },
  },
};

const meta = {
  title: "Thread/ElicitationPrompt",
  component: ElicitationPrompt,
  args: { requests: [singleSelect], onRespond: fn(), onAnswered: fn() },
  decorators: [
    (Story) => (
      <VStack width={560}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof ElicitationPrompt>;

export default meta;
type Story = StoryObj<typeof meta>;

// A number key picks once the card has armed; Submit sends the answer.
export const LongMultilineOptions: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText(/The current schema has no room/),
    ).toBeVisible();
    await waitFor(async () => {
      await userEvent.keyboard("2");
      await userEvent.click(canvas.getByRole("button", { name: /Submit/ }));
      await expect(args.onRespond).toHaveBeenCalledWith(
        { action: "accept", content: { question_1: "new-table" } },
        "story-single",
      );
    });
    await expect(args.onAnswered).toHaveBeenCalled();
  },
};

// All by keyboard: ↓ moves the pick, and Enter submits it rather than picking
// the first row again.
export const ArrowsAndEnter: Story = {
  play: async ({ args, userEvent }) => {
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await waitFor(async () => {
      await userEvent.keyboard("{Enter}");
      await expect(args.onRespond).toHaveBeenCalledWith(
        { action: "accept", content: { question_1: "new-table" } },
        "story-single",
      );
    });
  },
};

export const MultiSelect: Story = {
  args: { requests: [multiSelect] },
  play: async ({ canvas, userEvent }) => {
    const [first, second] = canvas.getAllByRole("checkbox");
    await userEvent.click(first);
    await userEvent.click(second);
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
  },
};

// Asked in the thread the sub-agent works for, so it says who's asking.
export const FromASubAgent: Story = {
  args: {
    requests: [
      { ...multiSelect, threadId: "sub-agent", ownerThreadId: "story" },
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("from a sub-agent")).toBeVisible();
  },
};

// Two forms at once: `]` steps to the next, Escape declines the one shown,
// and the composer isn't back until the last is answered.
export const Several: Story = {
  args: { requests: [singleSelect, multiSelect] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText(/1 of 2/)).toBeVisible();
    canvas.getByRole("button", { name: /Decline/ }).focus();
    await userEvent.keyboard("]");
    await expect(canvas.getByText(/Which checks should run/)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(args.onRespond).toHaveBeenCalledWith(
      { action: "decline" },
      "story-multi",
    );
    await expect(args.onAnswered).not.toHaveBeenCalled();
  },
};
