import type { ElicitationRequestPayload } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor, within } from "storybook/test";
import ElicitationPrompt from "./ElicitationPrompt";
import { TouchPromptsContext } from "./promptContext";
import {
  claudeQuestions,
  copilotChoice,
  copilotText,
  layoutQuestion,
  longQuestion,
  mixedPreviews,
  multiSelect,
  twoQuestions,
} from "./questionFixtures";

const width =
  (px: number): Decorator =>
  (Story) => (
    <VStack width={px} maxWidth="calc(100vw - 80px)">
      <Story />
    </VStack>
  );

const meta = {
  title: "Thread/ElicitationPrompt",
  component: ElicitationPrompt,
  args: { requests: [layoutQuestion], onRespond: fn(), onAnswered: fn() },
  decorators: [width(760)],
} satisfies Meta<typeof ElicitationPrompt>;

export default meta;
type Story = StoryObj<typeof meta>;

const accept = (content: Record<string, unknown>) => ({
  action: "accept",
  content,
});

// The card takes the focus once it's up, and ignores Enter and the number keys
// for a moment longer: a story's first such key is pressed until it takes.
type Canvas = Parameters<NonNullable<Story["play"]>>[0]["canvas"];
const cardFocused = (canvas: Canvas) =>
  waitFor(() =>
    expect(
      canvas.getByRole("region", { name: /^Question from/ }),
    ).toHaveFocus(),
  );

// Four things, each once: who asks and about what, the question, the options,
// and what the picked one looks like. ↓ moves the pick and the preview with it.
export const WithPreviews: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Claude Code asks")).toBeVisible();
    await expect(canvas.getAllByText("Layout")).toHaveLength(1);
    await expect(
      canvas.getAllByText("How should the reports page be laid out?"),
    ).toHaveLength(1);
    await expect(
      canvas.getByText("Pick an option to see its preview"),
    ).toBeVisible();
    // Before a pick, what the first one looks like.
    await expect(
      canvas.getByRole("region", {
        name: "Preview: Tabs across the top (Recommended)",
      }),
    ).toBeVisible();

    await cardFocused(canvas);
    await userEvent.keyboard("{ArrowDown}");
    const [first, second] = canvas.getAllByRole("option");
    await expect(first).toHaveFocus();
    await expect(first).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}");
    await expect(second).toHaveFocus();
    await expect(first).not.toHaveAttribute("aria-selected", "true");
    await expect(
      canvas.getByRole("region", { name: "Preview: List beside the report" }),
    ).toHaveTextContent(/By person/);

    // The options are one tab stop, then the preview, then the Other box.
    await userEvent.tab();
    await expect(
      canvas.getByRole("region", { name: "Preview: List beside the report" }),
    ).toHaveFocus();
    // Arrows scroll it from there.
    await userEvent.keyboard("{ArrowDown}");
    await expect(second).toHaveAttribute("aria-selected", "true");
    await userEvent.tab();
    await expect(canvas.getByRole("textbox")).toHaveFocus();
    await userEvent.tab({ shift: true });
    await userEvent.tab({ shift: true });
    await expect(second).toHaveFocus();

    await waitFor(async () => {
      await userEvent.keyboard("{Enter}");
      await expect(args.onRespond).toHaveBeenCalledWith(
        accept({ q0: "List beside the report" }),
        "story-previews",
      );
    });
    await expect(args.onRespond).toHaveBeenCalledTimes(1);
    await expect(args.onAnswered).toHaveBeenCalled();
  },
};

// No room beside the options: the preview goes under them.
export const PreviewsInANarrowPanel: Story = {
  decorators: [width(440)],
  play: async ({ canvas, userEvent }) => {
    await waitFor(async () => {
      await userEvent.keyboard("3");
      await expect(
        canvas.getByRole("option", { name: /A page each/ }),
      ).toHaveAttribute("aria-selected", "true");
    });
    // Its fenced part is code; the rest is as written.
    await expect(
      canvas.getByText("A report opens on its own page."),
    ).toBeVisible();
    await expect(canvas.queryByText(/```/)).toBeNull();
  },
};

// The pane stays, so picking the other one moves nothing.
export const SomeWithoutAPreview: Story = {
  args: { requests: [mixedPreviews] },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByRole("region", { name: "Preview: The chart, empty" }),
    ).toBeVisible();
    await userEvent.click(canvas.getByText("Nothing at all"));
    const pane = canvas.getByRole("region", {
      name: "Preview: Nothing at all",
    });
    await expect(pane).toHaveTextContent("No preview for this option");
    await expect(
      canvas.getByText("Pick an option to see its preview"),
    ).toBeVisible();
  },
};

// Everything at its longest: all of it is there, and the buttons stay in view.
export const LongText: Story = {
  args: { requests: [longQuestion] },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(longQuestion.message)).toBeVisible();
    await expect(canvas.getAllByText(/Risks:/)[0]).toBeVisible();
    await userEvent.click(canvas.getByText(/Migrate the table/));
    await expect(canvas.getByText(/Row 30/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: /Submit/ })).toBeVisible();
  },
};

// Markup in a preview is text, whatever it says.
export const MarkupInAPreview: Story = {
  args: {
    requests: [
      claudeQuestions("story-markup", [
        {
          question: "Which button?",
          header: "Button",
          options: [
            { label: "Plain", preview: '<button onclick="go()">Go</button>' },
            { label: "Block", preview: "```html preview\n<b>Go</b>\n```" },
          ],
        },
      ]),
    ],
  },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByText('<button onclick="go()">Go</button>'),
    ).toBeVisible();
    await userEvent.click(canvas.getByText("Block"));
    await expect(
      canvas.getByRole("region", { name: "Preview: Block" }),
    ).toHaveTextContent("<b>Go</b>");
    await expect(canvas.queryByRole("button", { name: /^Go/ })).toBeNull();
    await expect(canvas.queryByTitle(/preview/i)).toBeNull();
  },
};

// One question at a time, each the only large line, with its topic above.
export const TwoQuestions: Story = {
  args: { requests: [twoQuestions] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Question 1 of 2 · Chart")).toBeVisible();
    await expect(canvas.queryByText("Claude has some questions")).toBeNull();
    await waitFor(async () => {
      await userEvent.keyboard("2");
      await expect(
        canvas.getByRole("option", { name: /Line/ }),
      ).toHaveAttribute("aria-selected", "true");
    });
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Question 2 of 2 · Export")).toBeVisible();
    await expect(
      canvas.queryByText("Which chart should the summary open on?"),
    ).toBeNull();
    // Several can be picked: a number ticks.
    await userEvent.keyboard("13{Enter}");
    await expect(args.onRespond).toHaveBeenCalledWith(
      accept({ q0: "Line", q1: ["CSV", "JSON"] }),
      "story-two",
    );
  },
};

// ↑/↓ only move, Space ticks, and what's typed goes along with the ticks.
export const MultiSelectAndOther: Story = {
  args: { requests: [multiSelect] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByRole("listbox")).toHaveAttribute(
      "aria-multiselectable",
      "true",
    );
    const [first, second] = canvas.getAllByRole("option");
    await cardFocused(canvas);
    await userEvent.keyboard("{ArrowDown}");
    await expect(first).toHaveFocus();
    await expect(first).not.toBeChecked();
    await userEvent.keyboard(" {ArrowDown} ");
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
    await userEvent.keyboard(" ");
    await expect(second).not.toBeChecked();

    await userEvent.type(canvas.getByRole("textbox"), "Lint 2");
    await expect(first).toBeChecked();
    await waitFor(async () => {
      await userEvent.keyboard("{Enter}");
      await expect(args.onRespond).toHaveBeenCalledWith(
        accept({ q0: ["Types"], q0_other: "Lint 2" }),
        "story-multi",
      );
    });
  },
};

// For a one-of question it's a pick or your own words: writing takes the pick
// back, picking takes the words back.
export const OtherInsteadOfAPick: Story = {
  args: { requests: [twoQuestions] },
  play: async ({ canvas, userEvent }) => {
    const bars = canvas.getByRole("option", { name: /Bars/ });
    const other = canvas.getByRole("textbox");
    await userEvent.click(bars);
    await userEvent.type(other, "Dots");
    await expect(bars).not.toHaveAttribute("aria-selected", "true");
    await userEvent.click(bars);
    await expect(other).toHaveValue("");
    await expect(bars).toHaveAttribute("aria-selected", "true");
  },
};

// Enter with nothing picked says so, rather than skip the question unasked.
// Skip is its own button.
export const EnterWithoutAnAnswer: Story = {
  args: { requests: [layoutQuestion] },
  play: async ({ args, canvas, userEvent }) => {
    await waitFor(async () => {
      await userEvent.keyboard("{Enter}");
      await expect(canvas.getByRole("alert")).toHaveTextContent(
        "Pick or type an answer, or skip the question.",
      );
    });
    await expect(args.onRespond).not.toHaveBeenCalled();
    await userEvent.type(canvas.getByRole("textbox"), "A");
    await expect(canvas.queryByRole("alert")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Skip" }));
    await expect(args.onRespond).toHaveBeenCalledWith(
      accept({}),
      "story-previews",
    );
  },
};

// An Enter or a number meant for the message box, right as the card appears,
// does nothing: not on the card, nor on an option an arrow moved to.
export const StrayEnter: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await cardFocused(canvas);
    await userEvent.keyboard("{Enter}2");
    await expect(canvas.queryByRole("alert")).toBeNull();
    for (const option of canvas.getAllByRole("option")) {
      await expect(option).not.toHaveAttribute("aria-selected", "true");
    }
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onRespond).not.toHaveBeenCalled();
  },
};

// Copilot's: the message is the question, however long, and its field's title
// the topic.
export const CopilotChoice: Story = {
  args: { requests: [copilotChoice] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("GitHub Copilot asks")).toBeVisible();
    await expect(canvas.getByText("Rounding")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Skip" })).toBeNull();
    await waitFor(async () => {
      await userEvent.keyboard("2{Enter}");
      await expect(args.onRespond).toHaveBeenCalledWith(
        accept({ rounding: "Round the sum" }),
        "story-copilot",
      );
    });
  },
};

// Nothing to pick: the box has the focus.
export const CopilotFreeText: Story = {
  args: { requests: [copilotText] },
  play: async ({ args, canvas, userEvent }) => {
    const box = canvas.getByRole("textbox");
    await expect(box).toHaveFocus();
    await expect(
      canvas.getByText("Shown in the menu, so keep it short."),
    ).toBeVisible();
    await userEvent.keyboard("Hours in 2 weeks");
    await waitFor(async () => {
      await userEvent.keyboard("{Enter}");
      await expect(args.onRespond).toHaveBeenCalledWith(
        accept({ name: "Hours in 2 weeks" }),
        "story-copilot-text",
      );
    });
  },
};

const plainForm: ElicitationRequestPayload = {
  id: "story-plain",
  threadId: "story",
  message: "I need a few details to set up the project.",
  schema: {
    type: "object",
    title: "Project setup",
    properties: {
      database: {
        type: "string",
        title: "Database",
        oneOf: [
          { const: "sqlite", title: "SQLite" },
          { const: "postgres", title: "Postgres" },
        ],
      },
      port: {
        type: "integer",
        title: "Port",
        description: "Where the server listens.",
        minimum: 1024,
      },
      is_public: { type: "boolean", title: "Reachable from other computers?" },
    },
    required: ["database", "port", "is_public"],
  },
};

// A form from any other agent, with nothing of ours in it. What it's for shows
// once, on the first question.
export const PlainForm: Story = {
  args: { requests: [plainForm] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Asked you a question")).toBeVisible();
    await expect(canvas.getByText("Database")).toBeVisible();
    await expect(canvas.getByText(/I need a few details/)).toBeVisible();
    await waitFor(async () => {
      await userEvent.keyboard("1");
      await expect(canvas.getAllByRole("option")[0]).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
    await userEvent.keyboard("{Enter}");
    await expect(canvas.queryByText(/I need a few details/)).toBeNull();
    // The number box keeps what's typed until Enter: the same one goes on.
    await userEvent.keyboard("8080{Enter}");
    await userEvent.keyboard("2{Enter}");
    await expect(args.onRespond).toHaveBeenCalledWith(
      accept({ database: "sqlite", port: 8080, is_public: false }),
      "story-plain",
    );
  },
};

// Nothing to fill in: yes or no.
export const YesOrNo: Story = {
  args: {
    requests: [
      {
        id: "story-yes-no",
        threadId: "story",
        message: "The preview is ready. Shall I go on?",
        schema: { type: "object", properties: {} },
      },
    ],
  },
  play: async ({ args, userEvent }) => {
    await waitFor(async () => {
      await userEvent.keyboard("1");
      await expect(args.onRespond).toHaveBeenCalledWith(
        accept({}),
        "story-yes-no",
      );
    });
  },
};

// Asked in the thread the sub-agent works for, so it says who's asking.
export const FromASubAgent: Story = {
  args: {
    requests: [
      { ...layoutQuestion, threadId: "sub-agent", ownerThreadId: "story" },
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("from a sub-agent · Layout")).toBeVisible();
  },
};

// Two forms at once: `]` steps to the next, Escape declines the one shown,
// and the composer isn't back until the last is answered.
export const Several: Story = {
  args: { requests: [layoutQuestion, multiSelect] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("1 of 2")).toBeVisible();
    canvas.getByRole("button", { name: /Decline/ }).focus();
    await userEvent.keyboard("]");
    await expect(canvas.getByText(multiSelect.message)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(args.onRespond).toHaveBeenCalledWith(
      { action: "decline" },
      "story-multi",
    );
    await expect(args.onAnswered).not.toHaveBeenCalled();
  },
};

// The phone's: rows and buttons for a finger, no keys shown.
export const Touch: Story = {
  decorators: [
    (Story) => (
      <TouchPromptsContext value={true}>
        <Story />
      </TouchPromptsContext>
    ),
    width(360),
  ],
  play: async ({ args, canvas, userEvent }) => {
    const row = canvas.getByRole("option", { name: /List beside the report/ });
    await expect(within(row).queryByText("2")).toBeNull();
    await userEvent.click(row);
    await waitFor(async () => {
      await userEvent.click(canvas.getByRole("button", { name: "Submit" }));
      await expect(args.onRespond).toHaveBeenCalledWith(
        accept({ q0: "List beside the report" }),
        "story-previews",
      );
    });
  },
};
