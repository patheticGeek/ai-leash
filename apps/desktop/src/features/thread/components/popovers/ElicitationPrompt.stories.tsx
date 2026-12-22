import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ElicitationRequestPayload } from "../../../../lib/tauriApi";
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
  args: { request: singleSelect, onRespond: () => {} },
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

export const LongMultilineOptions: Story = {};

export const MultiSelect: Story = { args: { request: multiSelect } };
