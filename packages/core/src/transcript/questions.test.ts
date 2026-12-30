import { describe, expect, it } from "vitest";
import { questionCall } from "./questions.ts";

const ONE = "Which database should the app use?";
const TWO = 'Which checks, "fast" or all of them?';

const claude = (result?: string, questions: unknown = [ONE, TWO].map(ask)) => ({
  name: "Ask you a question",
  args: { questions },
  result,
});
function ask(question: string) {
  return { question, header: "Topic", options: [{ label: "A" }] };
}
const answersOf = (call: Parameters<typeof questionCall>[0]) =>
  questionCall(call)?.questions.map((q) => q.answer);

describe("questionCall, Claude", () => {
  it("reads each question's answer", () => {
    expect(
      questionCall(
        claude(
          `Your questions have been answered: "${ONE}"="SQLite", "${TWO}"="Types, Lint". You can now continue with these answers in mind.`,
        ),
      ),
    ).toEqual({
      outcome: "answered",
      questions: [
        { question: ONE, topic: "Topic", answer: "SQLite" },
        { question: TWO, topic: "Topic", answer: "Types, Lint" },
      ],
    });
  });

  it("keeps quotes, commas and full stops in what was typed", () => {
    const typed = 'Use "both". Then, "later", decide.';
    expect(
      answersOf(
        claude(
          `The user answered: "${ONE}"="${typed}", "${TWO}"="${typed}". Read the answers carefully — they may request changes.`,
        ),
      ),
    ).toEqual([typed, typed]);
  });

  it("leaves out the preview that comes back with a pick", () => {
    const preview = 'selected preview:\n+--+\n| "x" |\n+--+';
    expect(
      answersOf(
        claude(
          `Your questions have been answered: "${ONE}"="Tabs" ${preview}, "${TWO}"="Split" ${preview}. You can now continue with these answers in mind.`,
        ),
      ),
    ).toEqual(["Tabs", "Split"]);
  });

  it("has no answer for a skipped question", () => {
    expect(
      answersOf(
        claude(
          `Your questions have been answered: "${TWO}"="Fast". You can now continue with these answers in mind.`,
        ),
      ),
    ).toEqual([null, "Fast"]);
  });

  it("knows a refusal, and going on without an answer", () => {
    for (const [result, outcome] of [
      ["Error: The user declined to answer.", "declined"],
      ["User declined to answer", "declined"],
      ["The user dismissed the questions.", "declined"],
      ["The user did not answer the questions.", "unanswered"],
      [undefined, "waiting"],
    ]) {
      expect(questionCall(claude(result))).toMatchObject({
        outcome,
        questions: [{ answer: null }, { answer: null }],
      });
    }
  });

  it("gives up on anything it doesn't know", () => {
    const answered = `Your questions have been answered: "${ONE}"="SQLite"`;
    for (const call of [
      claude("Something else"),
      claude("Error: The tool crashed"),
      claude(""),
      // Cut short.
      claude(answered),
      claude(`${answered}. Something new.`),
      // More was said than the answers.
      claude(`${answered}. They also wrote: "Wait."`),
      claude(
        'Your questions have been answered: "Another?"="Yes". You can now continue with these answers in mind.',
      ),
      claude(`${answered}, "${ONE}"="Postgres". You can now continue`),
      claude(undefined, "[not a list]"),
      claude(undefined, []),
      claude(undefined, [{ header: "No question" }]),
      claude(undefined, [ask(ONE), ask(ONE)]),
      { name: "Ask you a question", args: null },
      { ...claude(), name: "some_other_tool" },
    ]) {
      expect(questionCall(call)).toBeNull();
    }
  });
});

describe("questionCall, Copilot", () => {
  const copilot = (
    result: string | undefined,
    properties: Record<string, unknown>,
    message = "I need to know two things.",
  ) => ({
    name: "ask_user",
    args: { message, requestedSchema: { type: "object", properties } },
    result,
  });
  const database = {
    type: "string",
    title: "Database",
    oneOf: [{ const: "sqlite", title: "SQLite" }],
  };

  it("takes one question from the message, its answer as it was shown", () => {
    for (const result of ["sqlite", "database=sqlite"]) {
      expect(
        questionCall(copilot(`User responded: ${result}`, { database }, ONE)),
      ).toEqual({
        outcome: "answered",
        questions: [{ question: ONE, topic: "Database", answer: "SQLite" }],
      });
    }
  });

  it("takes several from the fields", () => {
    expect(
      questionCall(
        copilot("User responded: database=sqlite, port=80, or 8080", {
          database,
          port: { type: "string" },
          name: { type: "string", title: "Name" },
        }),
      ),
    ).toEqual({
      outcome: "answered",
      message: "I need to know two things.",
      questions: [
        { question: "Database", answer: "SQLite" },
        { question: "port", answer: "80, or 8080" },
        { question: "Name", answer: null },
      ],
    });
  });

  it("knows when there was no answer", () => {
    expect(
      questionCall(
        copilot("The user is not available to respond and will review later.", {
          database,
        }),
      )?.outcome,
    ).toBe("unanswered");
    expect(
      questionCall(copilot("User cancelled the request", { database }))
        ?.outcome,
    ).toBe("declined");
  });

  it("gives up rather than guess", () => {
    for (const call of [
      copilot("User responded: something", { database, name: {} }),
      copilot("User responded:", { database }),
      copilot("User responded: database=a, database=b", { database }),
      copilot("Error: No form", { database }),
      { name: "ask_user", args: { message: ONE, requestedSchema: "{}" } },
      { name: "ask_user", args: { requestedSchema: { properties: {} } } },
    ]) {
      expect(questionCall(call)).toBeNull();
    }
  });
});
