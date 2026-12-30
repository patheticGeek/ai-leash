import type {
  ElicitationPropertySchema,
  ElicitationSchema,
} from "@ai-leash/core/types";
import { describe, expect, it } from "vitest";
import {
  type ElicitationQuestion,
  elicitationFields,
  elicitationQuestion,
  elicitationSteps,
} from "./elicitationForm";

type Properties = Record<string, ElicitationPropertySchema>;

const ours = (fields: Record<string, unknown>) => ({
  _meta: { "sh.pgd.ai-leash": fields },
});
const choice = (rest: Record<string, unknown> = {}) =>
  ({
    type: "string",
    oneOf: [
      { const: "A", title: "A" },
      { const: "B", title: "B" },
    ],
    ...rest,
  }) as ElicitationPropertySchema;

function questions(
  message: string,
  properties: Properties,
  schema: Partial<ElicitationSchema> = {},
): ElicitationQuestion[] {
  const form: ElicitationSchema = { type: "object", properties, ...schema };
  const steps = elicitationSteps(elicitationFields(form));
  return (steps.length > 0 ? steps : [undefined]).map((_, i) =>
    elicitationQuestion({ message, schema: form }, steps, i),
  );
}

describe("elicitationQuestion", () => {
  it("takes one Claude question from the message, its header as the topic", () => {
    expect(
      questions("Which layout?", {
        q0: choice({ title: "Layout" }),
        q0_other: {
          type: "string",
          title: "Other",
          ...ours({ otherFor: "q0" }),
        },
      }),
    ).toEqual([{ headline: "Which layout?", topic: "Layout", help: [] }]);
  });

  it("takes several from their titles, and drops the filler message", () => {
    expect(
      questions(
        "Claude has some questions",
        {
          q0: choice({ title: "Which layout?", ...ours({ header: "Layout" }) }),
          q1: choice({ title: "Which theme?", ...ours({ header: "Theme" }) }),
        },
        ours({ isMessageFiller: true }),
      ),
    ).toEqual([
      { headline: "Which layout?", topic: "Layout", help: [] },
      { headline: "Which theme?", topic: "Theme", help: [] },
    ]);
  });

  it("reads what Claude's adapter sent before", () => {
    const q = (title: string, description: string) =>
      choice({ title, description });
    expect(
      questions("Which layout?", { q0: q("Layout", "Which layout?") }),
    ).toEqual([{ headline: "Which layout?", topic: "Layout", help: [] }]);
    expect(
      questions("Claude has some questions", {
        q0: q("Layout", "Which layout?"),
        q1: q("Theme", "Pick a theme."),
      }),
    ).toEqual([
      { headline: "Which layout?", topic: "Layout", help: [] },
      { headline: "Pick a theme.", topic: "Theme", help: [] },
    ]);
    const [field] = elicitationFields({
      type: "object",
      properties: {
        q0: choice({ oneOf: [{ const: "Tabs", title: "Tabs — More room" }] }),
      },
    });
    expect(field).toMatchObject({
      choices: [{ value: "Tabs", title: "Tabs", description: "More room" }],
    });
  });

  it("takes Copilot's from the message, its description as help", () => {
    expect(
      questions("Which database should I use?", {
        database: choice({
          title: "Database",
          description: "For local development only.",
        }),
      }),
    ).toEqual([
      {
        headline: "Which database should I use?",
        topic: "Database",
        help: ["For local development only."],
      },
    ]);
  });

  it("prefers a field that asks to a message that doesn't", () => {
    expect(
      questions("I need one more thing before I start.", {
        name: { type: "string", title: "What should the project be called?" },
      }),
    ).toEqual([
      {
        headline: "What should the project be called?",
        topic: undefined,
        help: ["I need one more thing before I start."],
      },
    ]);
  });

  it("says what several fields are for once, on the first", () => {
    const shown = questions("Set up the project.", {
      language: choice({ title: "Language", description: "Choose one." }),
      tools: choice({ title: "Tools" }),
    });
    expect(shown).toEqual([
      {
        headline: "Language",
        topic: undefined,
        help: ["Choose one.", "Set up the project."],
      },
      { headline: "Tools", topic: undefined, help: [] },
    ]);
  });

  it("never shows a text twice, whatever its case or last mark", () => {
    const [shown] = questions(
      "Which port?",
      { port: { type: "integer", title: "which  port", description: "Port" } },
      { title: "Which port", description: "port." },
    );
    expect(shown).toEqual({
      headline: "Which port?",
      topic: undefined,
      help: ["Port"],
    });
  });

  it("keeps a title too long for the header line, as help", () => {
    const title = "How the settings are stored between two versions of the app";
    expect(questions("Which one?", { a: choice({ title }) })).toEqual([
      { headline: "Which one?", topic: undefined, help: [title] },
    ]);
  });

  it("has a question for a bare form and for one without fields", () => {
    expect(questions("Fill this in", { a_b: choice(), c: choice() })).toEqual([
      { headline: "a b", topic: undefined, help: ["Fill this in"] },
      { headline: "c", topic: undefined, help: [] },
    ]);
    expect(questions("Go on?", {})).toEqual([
      { headline: "Go on?", topic: undefined, help: [] },
    ]);
  });

  it("survives a `_meta` that isn't ours, or isn't right", () => {
    for (const meta of [
      null,
      { other: 1 },
      { "sh.pgd.ai-leash": "x" },
      { "sh.pgd.ai-leash": { header: 3, preview: {}, otherFor: [] } },
    ]) {
      const schema = {
        type: "object",
        properties: {
          a: choice({
            title: "Which?",
            _meta: meta,
            oneOf: [{ const: "A", title: "A", _meta: meta }],
          }),
        },
        _meta: meta,
      } as unknown as ElicitationSchema;
      const [field] = elicitationFields(schema);
      expect(field).toMatchObject({
        header: undefined,
        choices: [{ preview: undefined }],
      });
    }
  });
});

describe("elicitationSteps", () => {
  const steps = (properties: Properties) =>
    elicitationSteps(elicitationFields({ type: "object", properties })).map(
      ({ field, other, isOtherInstead }) => [
        field.name,
        other?.name,
        isOtherInstead,
      ],
    );
  const text = (rest: Record<string, unknown> = {}) =>
    ({ type: "string", title: "Text", ...rest }) as ElicitationPropertySchema;

  it("keeps a free-text question of its own after a choice", () => {
    expect(steps({ database: choice(), reason: text() })).toEqual([
      ["database", undefined, false],
      ["reason", undefined, false],
    ]);
  });

  it("puts an Other box under the choice it names", () => {
    expect(
      steps({ a: choice(), x: text(ours({ otherFor: "a" })), b: text() }),
    ).toEqual([
      ["a", "x", true],
      ["b", undefined, false],
    ]);
    expect(
      steps({ a: choice(), a_other: text(ours({ otherFor: "z" })) }),
    ).toHaveLength(2);
  });

  it("knows one by its name from adapters that don't say", () => {
    expect(steps({ q0: choice(), q0_other: text() })).toEqual([
      ["q0", "q0_other", true],
    ]);
    // Perhaps a note on the pick: both are sent.
    expect(steps({ q: choice(), q_custom: text() })).toEqual([
      ["q", "q_custom", false],
    ]);
  });

  it("joins a multi-select's Other to its ticks", () => {
    const many = {
      type: "array",
      items: { anyOf: [{ const: "A", title: "A" }] },
    } as ElicitationPropertySchema;
    expect(steps({ q0: many, q0_other: text() })).toEqual([
      ["q0", "q0_other", false],
    ]);
  });
});
