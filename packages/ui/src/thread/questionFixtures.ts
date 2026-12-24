import type {
  ElicitationPropertySchema,
  ElicitationRequestPayload,
  ElicitationSchema,
} from "@ai-leash/core/types";

// The stories' questions, in the shapes the agents send them. All made up.

const ours = (fields: Record<string, unknown>) => ({
  _meta: { "sh.pgd.ai-leash": fields },
});

interface FixtureOption {
  label: string;
  description?: string;
  preview?: string;
}

const claudeOption = ({ label, description, preview }: FixtureOption) => ({
  const: label,
  title: label,
  description,
  ...(preview ? ours({ preview }) : {}),
});

const claudeOther = (name: string): ElicitationPropertySchema => ({
  type: "string",
  title: "Other",
  description: "Your own answer",
  ...ours({ otherFor: name }),
});

// What Claude's adapter makes of `AskUserQuestion` (packages/acp-claude).
export function claudeQuestions(
  id: string,
  questions: {
    question: string;
    header: string;
    isMultiple?: boolean;
    options: FixtureOption[];
  }[],
): ElicitationRequestPayload {
  const isOne = questions.length === 1;
  const properties: Record<string, ElicitationPropertySchema> = {};
  questions.forEach((q, i) => {
    const name = `q${i}`;
    const title = isOne ? q.header : q.question;
    const meta = isOne ? {} : ours({ header: q.header });
    const options = q.options.map(claudeOption);
    properties[name] = q.isMultiple
      ? { type: "array", title, items: { anyOf: options }, ...meta }
      : { type: "string", title, oneOf: options, ...meta };
    properties[`${name}_other`] = claudeOther(name);
  });
  const schema: ElicitationSchema = {
    type: "object",
    properties,
    ...(isOne ? {} : ours({ isMessageFiller: true })),
  };
  return {
    id,
    threadId: "story",
    agentLabel: "Claude Code",
    message: isOne ? questions[0].question : "Claude has some questions",
    schema,
  };
}

export const tabsPreview = `┌──────────────────────────────────────┐
│ Reports                        [ + ] │
├────────────┬───────────┬─────────────┤
│  Summary   │  Weekly   │  By person  │
├────────────┴───────────┴─────────────┤
│                                      │
│   ▁▃▅▇▅▃▁   128 hours                │
│                                      │
└──────────────────────────────────────┘`;

export const splitPreview = `┌───────────┬──────────────────────────┐
│ Summary   │ Weekly                   │
│ Weekly  ● │                          │
│ By person │   ▁▃▅▇▅▃▁   128 hours    │
│           │                          │
└───────────┴──────────────────────────┘`;

export const codePreview = `One route per report:

\`\`\`ts
const routes = {
  "/reports/summary": Summary,
  "/reports/weekly": Weekly,
};
\`\`\`

A report opens on its own page.`;

// As big as they come: 32 lines of 80 columns.
export const bigPreview = Array.from({ length: 32 }, (_, i) =>
  i === 0
    ? `┌${"─".repeat(78)}┐`
    : i === 31
      ? `└${"─".repeat(78)}┘`
      : `│ ${`Row ${i}`.padEnd(20)}${"·".repeat(48)}${String(i * 7).padStart(8)} │`,
).join("\n");

export const layoutQuestion = claudeQuestions("story-previews", [
  {
    question: "How should the reports page be laid out?",
    header: "Layout",
    options: [
      {
        label: "Tabs across the top (Recommended)",
        description:
          "One report at a time, with the whole width to itself. Adding a fifth report still fits.",
        preview: tabsPreview,
      },
      {
        label: "List beside the report",
        description:
          "Every report stays in sight, at the cost of a third of the width.",
        preview: splitPreview,
      },
      {
        label: "A page each",
        description: "Every report has a link of its own.",
        preview: codePreview,
      },
    ],
  },
]);

export const mixedPreviews = claudeQuestions("story-mixed", [
  {
    question: "What should an empty report show?",
    header: "Empty state",
    options: [
      {
        label: "Nothing at all",
        description: "The page stays blank until there are hours to count.",
      },
      {
        label: "The chart, empty",
        description: "The same frame, so nothing moves once hours arrive.",
        preview: tabsPreview,
      },
    ],
  },
]);

const longDescription =
  "Keep the existing table and add a migration that fills the new column from the old text. This changes the least, but it runs when the app starts and can take a few seconds on a large database.\n\nRisks:\n- it can't be undone without a backup\n- older versions of the app won't open the file afterwards, so everyone has to update together";

// As long as they come: a question of some 380 characters, descriptions of 335.
export const longQuestion = claudeQuestions("story-long", [
  {
    question:
      "Hours are saved as text today (\"7h 30m\"), which is why the weekly total can't be sorted and why a report over a whole year takes seconds to open. To fix both I need to change how they're stored, and there are three ways to go about it, which differ in what happens to the hours people have already entered. Which one do you want, given that some teams have several years of them in there?",
    header: "Stored hours",
    options: [
      {
        label: "Migrate the table when the app starts",
        description: longDescription,
        preview: bigPreview,
      },
      {
        label: "Add a second column and fill it as rows are read",
        description: `${longDescription.split("\n\n")[0]}\n\nBoth columns have to be kept in step until every row has been read once.`,
        preview: splitPreview,
      },
      {
        label: "Leave the old hours as they are",
        description: "Only new ones are saved as minutes.",
      },
    ],
  },
]);

export const twoQuestions = claudeQuestions("story-two", [
  {
    question: "Which chart should the summary open on?",
    header: "Chart",
    options: [
      { label: "Bars", description: "Easy to compare one week to the next." },
      { label: "Line", description: "Shows a trend over many weeks." },
    ],
  },
  {
    question: "Which formats should a report export to?",
    header: "Export",
    isMultiple: true,
    options: [
      { label: "CSV", description: "Opens in any spreadsheet." },
      { label: "PDF", description: "Looks as it does on screen." },
      { label: "JSON" },
    ],
  },
]);

export const multiSelect = claudeQuestions("story-multi", [
  {
    question: "Which checks should run before I open the pull request?",
    header: "Checks",
    isMultiple: true,
    options: [
      { label: "Types", description: "Fast, and catches most mistakes." },
      { label: "Unit tests", description: "About a minute." },
      {
        label: "End to end",
        description: "Slow: they run in the background.",
      },
    ],
  },
]);

// What Copilot sends for `ask_user`: a message, and a field to answer it in.
export function copilotQuestion(
  id: string,
  message: string,
  properties: Record<string, ElicitationPropertySchema>,
): ElicitationRequestPayload {
  return {
    id,
    threadId: "story",
    agentLabel: "GitHub Copilot",
    message,
    schema: {
      type: "object",
      properties,
      required: Object.keys(properties),
    },
  };
}

export const copilotChoice = copilotQuestion(
  "story-copilot",
  "I found two places that work out the weekly total, and they round differently: the page rounds each day, the export rounds the sum. I'd rather have one of them, used by both. It changes the numbers some people already see, by a few minutes a week at most. Which way of rounding should I keep?",
  {
    rounding: {
      type: "string",
      title: "Rounding",
      description: "How the weekly total is rounded",
      enum: ["Round each day", "Round the sum"],
    },
  },
);

export const copilotText = copilotQuestion(
  "story-copilot-text",
  "What should the new report be called?",
  {
    name: {
      type: "string",
      title: "Report name",
      description: "Shown in the menu, so keep it short.",
    },
  },
);
