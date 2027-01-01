// AskUserQuestion via canUseTool: input shape, answering, declining.
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-14-askuser");
const captured: any[] = [];

async function trial(
  name: string,
  prompt: string,
  answer: (input: any) => any,
) {
  console.log(`\n== ${name}`);
  const d = await go(run, name, prompt, {
    permissionMode: "default",
    maxTurns: 5,
    canUseTool: async (tool, input, o) => {
      const { signal, ...rest } = o as any;
      console.log(
        `  canUseTool ${tool}\n   input=${j(input, 1800)}\n   options=${j(rest, 500)}`,
      );
      captured.push({ name, tool, input, options: rest });
      if (tool !== "AskUserQuestion") return { behavior: "allow" };
      return answer(input);
    },
  });
  console.log(
    `  tool results: ${j(
      d.toolResults.map((r) => ({ c: r.content, e: r.is_error })),
      1200,
    )}`,
  );
  console.log(`  agent text: ${d.text.slice(0, 400)} ${d.error ?? ""}`);
  return d;
}

const P1 =
  "Before doing anything, use the AskUserQuestion tool to ask me ONE multiple-choice question: which database should the project use (options: Postgres, SQLite, MySQL). Then tell me which one I chose.";
const d1 = await trial("single-answer", P1, (input) => ({
  behavior: "allow",
  updatedInput: {
    questions: input.questions,
    answers: {
      [input.questions[0].question]: input.questions[0].options[1].label,
    },
  },
}));
run.check(
  "agent receives the answer chosen via updatedInput.answers",
  d1.text.includes(captured[0]?.input.questions[0].options[1].label),
  d1.text.slice(0, 120),
);

const P2 =
  "Use the AskUserQuestion tool ONCE with TWO questions in the same call: (1) single-select 'Which language?' with options TypeScript/Rust/Go; (2) multiSelect 'Which features?' with options Auth/Search/Billing/Export. Then repeat my answers back verbatim.";
const d2 = await trial("two-questions-multiselect", P2, (input) => {
  const [q1, q2] = input.questions;
  return {
    behavior: "allow",
    updatedInput: {
      questions: input.questions,
      answers: {
        [q1.question]: q1.options[0].label,
        [q2.question]: `${q2.options[0].label}, ${q2.options[2].label}`,
      },
    },
  };
});
run.log("d2", d2.text);

const _d3 = await trial("free-text-other", P1, (input) => ({
  behavior: "allow",
  updatedInput: {
    questions: input.questions,
    answers: {
      [input.questions[0].question]: "DuckDB (typed by user as Other)",
    },
    response: "Actually I prefer DuckDB",
    annotations: {
      [input.questions[0].question]: { notes: "small analytics workload" },
    },
  },
}));

const _d4 = await trial("deny", P1, () => ({
  behavior: "deny",
  message: "User declined to answer",
}));
const _d5 = await trial("allow-no-answers", P1, () => ({ behavior: "allow" }));
run.log("shapes", captured);
run.finish();
process.exit(0);
