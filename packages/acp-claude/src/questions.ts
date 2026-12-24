import {
  type ElicitationAnswer,
  type ElicitationAsk,
  EXT_NAMESPACE,
  QUESTION_FILLER_FIELD,
  QUESTION_HEADER_FIELD,
  QUESTION_OTHER_FIELD,
  QUESTION_PREVIEW_FIELD,
} from "@ai-leash/acp-core";
import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";

/** One of `AskUserQuestion`'s questions (`AskUserQuestionInput`, `sdk-tools.d.ts`). */
export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: QuestionOption[];
}

export interface QuestionOption {
  label: string;
  description?: string;
  /** Markdown or plain text for a monospace box (`previewFormat`), on some
   * single-choice questions' options. */
  preview?: string;
}

const ours = (fields: Record<string, unknown>) => ({
  _meta: { [EXT_NAMESPACE]: fields },
});

function choice(option: QuestionOption) {
  return {
    const: option.label,
    title: option.label,
    ...(option.description ? { description: option.description } : {}),
    ...(option.preview
      ? ours({ [QUESTION_PREVIEW_FIELD]: option.preview })
      : {}),
  };
}

/**
 * `AskUserQuestion` as one ACP form (`elicitation/create`) for all of its
 * questions (`claude-interactions.md` §3, "Proposed mapping"): question N
 * is property `qN` (single choice: `string` with `oneOf`; multi-select:
 * `array` of `anyOf`), followed by an optional free-text `qN_other`, the
 * "Other" answer the tool expects the UI to add (its options never include
 * one). AI Leash's form shows the free-text box under its question.
 *
 * A lone question is the form's message, so its field is titled with the
 * header. With several, each field's title is its question. Either way the
 * question is in the form once.
 */
export function questionForm(
  questions: readonly Question[],
  toolCallId?: string,
): ElicitationAsk {
  const only = questions.length === 1 ? questions[0] : undefined;
  const properties: Record<string, Record<string, unknown>> = {};
  questions.forEach((q, i) => {
    const name = `q${i}`;
    const heading = only
      ? { title: q.header || q.question }
      : {
          title: q.question,
          ...(q.header ? ours({ [QUESTION_HEADER_FIELD]: q.header }) : {}),
        };
    const choices = q.options.map(choice);
    properties[name] = q.multiSelect
      ? { type: "array", ...heading, items: { anyOf: choices } }
      : { type: "string", ...heading, oneOf: choices };
    properties[`${name}_other`] = {
      type: "string",
      title: "Other",
      description: "Your own answer",
      ...ours({ [QUESTION_OTHER_FIELD]: name }),
    };
  });
  return {
    message: only ? only.question : "Claude has some questions",
    requestedSchema: {
      type: "object",
      properties,
      ...(only ? {} : ours({ [QUESTION_FILLER_FIELD]: true })),
    },
    ...(toolCallId ? { toolCallId } : {}),
  };
}

/**
 * The form's answer as `canUseTool`'s result. Accepting fills `answers`,
 * keyed by question text, multi-select labels joined with ", " (verified
 * shape). An "Other" text takes a single choice's place and joins a
 * multi-select's. The picked option's preview goes back with it
 * (`annotations`), as Claude Code's own form does. A question left blank is
 * marked `skipped` (`AskUserQuestionOutput.annotations`, `sdk-tools.d.ts`),
 * never sent as an allow without answers, which makes Claude ask again
 * (verified). Declining the form denies the tool, which Claude reports as
 * the user declining to answer (verified); dismissing it also stops the
 * turn, as a dismissed plan does.
 */
export function questionResult(
  questions: readonly Question[],
  input: Record<string, unknown>,
  answer: ElicitationAnswer,
): PermissionResult {
  if (answer.action === "decline")
    return { behavior: "deny", message: "The user declined to answer." };
  if (answer.action === "cancel")
    return {
      behavior: "deny",
      message: "The user dismissed the questions.",
      interrupt: true,
    };
  const answers: Record<string, string> = {};
  const annotations: Record<
    string,
    { preview: string } | { unanswered: "skipped" }
  > = {};
  questions.forEach((q, i) => {
    const typed = answer.content[`q${i}_other`];
    const other = typeof typed === "string" ? typed.trim() : "";
    const value = answer.content[`q${i}`];
    const picked = (Array.isArray(value) ? value : [value]).filter(
      (x): x is string => typeof x === "string" && x !== "",
    );
    const chosen =
      other && !q.multiSelect
        ? [other]
        : [...picked, ...(other ? [other] : [])];
    if (chosen.length === 0) {
      annotations[q.question] = { unanswered: "skipped" };
      return;
    }
    answers[q.question] = chosen.join(", ");
    const preview =
      !q.multiSelect && !other
        ? q.options.find((o) => o.label === picked[0])?.preview
        : undefined;
    if (preview) annotations[q.question] = { preview };
  });
  return {
    behavior: "allow",
    updatedInput: {
      ...input,
      answers,
      ...(Object.keys(annotations).length ? { annotations } : {}),
    },
  };
}

export function parseQuestions(input: Record<string, unknown>): Question[] {
  const raw = Array.isArray(input.questions) ? input.questions : [];
  return raw.flatMap((q) => {
    const x = q as Record<string, unknown>;
    if (typeof x.question !== "string") return [];
    const options = (Array.isArray(x.options) ? x.options : []).flatMap((o) => {
      const y = o as Record<string, unknown>;
      return typeof y.label === "string"
        ? [
            {
              label: y.label,
              ...(typeof y.description === "string"
                ? { description: y.description }
                : {}),
              ...(typeof y.preview === "string" && y.preview.trim()
                ? { preview: y.preview }
                : {}),
            },
          ]
        : [];
    });
    return [
      {
        question: x.question,
        ...(typeof x.header === "string" ? { header: x.header } : {}),
        multiSelect: x.multiSelect === true,
        options,
      },
    ];
  });
}
