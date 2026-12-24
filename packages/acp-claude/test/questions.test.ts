import type { ElicitationAnswer } from "@ai-leash/acp-core";
import { describe, expect, it } from "vitest";
import {
  parseQuestions,
  questionForm,
  questionResult,
} from "../src/questions.js";

const SPLIT = "+------+--------+\n| list | detail |\n+------+--------+";

const layout = {
  question: "Which layout should the inbox use?",
  header: "Layout",
  multiSelect: false,
  options: [
    { label: "Split view", description: "Both stay visible", preview: SPLIT },
    { label: "Tabs", description: "More room for each" },
  ],
};
const checks = {
  question: "Which checks should run first?",
  header: "Checks",
  multiSelect: true,
  options: [
    { label: "Lint", description: "Fast" },
    { label: "Tests", description: "Slow" },
  ],
};

const ours = (fields: Record<string, unknown>) => ({
  _meta: { "sh.pgd.ai-leash": fields },
});

describe("questionForm", () => {
  it("puts a lone question in the message, and nowhere else", () => {
    const form = questionForm(parseQuestions({ questions: [layout] }), "call");
    expect(form).toEqual({
      toolCallId: "call",
      message: layout.question,
      requestedSchema: {
        type: "object",
        properties: {
          q0: {
            type: "string",
            title: "Layout",
            oneOf: [
              {
                const: "Split view",
                title: "Split view",
                description: "Both stay visible",
                ...ours({ preview: SPLIT }),
              },
              {
                const: "Tabs",
                title: "Tabs",
                description: "More room for each",
              },
            ],
          },
          q0_other: {
            type: "string",
            title: "Other",
            description: "Your own answer",
            ...ours({ otherFor: "q0" }),
          },
        },
      },
    });
  });

  it("titles each of several with its question, the header beside it", () => {
    const form = questionForm(parseQuestions({ questions: [layout, checks] }));
    const { q0, q1 } = form.requestedSchema.properties;
    expect(q0).toMatchObject({
      title: layout.question,
      ...ours({ header: "Layout" }),
    });
    expect(q1).toMatchObject({
      type: "array",
      title: checks.question,
      ...ours({ header: "Checks" }),
    });
    expect(q0?.description).toBeUndefined();
    expect(form.requestedSchema).toMatchObject(ours({ isMessageFiller: true }));
  });
});

describe("questionResult", () => {
  const input = { questions: [layout, checks] };
  const questions = parseQuestions(input);
  const result = (content: Record<string, unknown>) => {
    const answer: ElicitationAnswer = { action: "accept", content };
    const r = questionResult(questions, input, answer);
    if (r.behavior !== "allow") throw new Error("denied");
    return r.updatedInput as Record<string, unknown>;
  };

  it("returns the picked option's preview with the answer", () => {
    expect(result({ q0: "Split view", q1: ["Lint", "Tests"] })).toEqual({
      ...input,
      answers: {
        [layout.question]: "Split view",
        [checks.question]: "Lint, Tests",
      },
      annotations: { [layout.question]: { preview: SPLIT } },
    });
  });

  it("adds a typed answer to a multi-select's ticks", () => {
    expect(
      result({ q0: "Tabs", q1: ["Lint"], q1_other: " a dry run " }),
    ).toMatchObject({
      answers: { [checks.question]: "Lint, a dry run" },
    });
    expect(result({ q0: "Tabs", q1_other: "a dry run" })).toMatchObject({
      answers: { [checks.question]: "a dry run" },
    });
  });

  it("takes a typed answer in a single choice's place", () => {
    expect(
      result({ q0: "Split view", q0_other: "A drawer", q1: ["Lint"] }),
    ).toEqual({
      ...input,
      answers: { [layout.question]: "A drawer", [checks.question]: "Lint" },
    });
  });

  it("marks a question left blank as skipped", () => {
    expect(result({ q0: "Tabs", q1: [], q1_other: " " })).toEqual({
      ...input,
      answers: { [layout.question]: "Tabs" },
      annotations: { [checks.question]: { unanswered: "skipped" } },
    });
  });
});
