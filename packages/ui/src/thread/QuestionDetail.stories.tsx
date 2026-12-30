import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { QuestionDetail } from "./ToolDetail";

const meta = {
  title: "Thread/QuestionDetail",
  component: QuestionDetail,
  args: {
    call: {
      outcome: "answered",
      questions: [
        {
          question: "Which chart should the summary open on?",
          topic: "Chart",
          answer: "Bars",
        },
        {
          question: "Which formats should a report export to?",
          topic: "Export",
          answer: "CSV, PDF",
        },
        {
          question: "What should an empty report show?",
          topic: "Empty state",
          answer: null,
        },
      ],
    },
  },
  decorators: [
    (Story) => (
      <VStack width={480} maxWidth="calc(100vw - 80px)">
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof QuestionDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Answered: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("CSV, PDF")).toBeVisible();
    await expect(canvas.getByText("Skipped")).toBeVisible();
  },
};

// Copilot's: what the fields are for, then each.
export const WithAMessage: Story = {
  args: {
    call: {
      outcome: "declined",
      message: "I need a few details to set up the project.",
      questions: [{ question: "Database", answer: null }],
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/a few details/)).toBeVisible();
    await expect(canvas.getByText("You declined to answer")).toBeVisible();
  },
};
