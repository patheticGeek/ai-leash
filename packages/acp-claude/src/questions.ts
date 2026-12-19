import type { ElicitationAnswer, ElicitationAsk } from "@ai-leash/acp-core";
import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";

/** One of `AskUserQuestion`'s questions (`AskUserQuestionInput`, `sdk-tools.d.ts`). */
export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}

/**
 * `AskUserQuestion` as one ACP form (`elicitation/create`) for all of its
 * questions (`claude-interactions.md` §3, "Proposed mapping"): question N
 * is property `qN` (single choice: `string` with `oneOf`; multi-select:
 * `array` of `anyOf`), followed by an optional free-text `qN_other`, the
 * "Other" answer the tool expects the UI to add (its options never include
 * one). AI Leash's form shows the free-text box under its question.
 */
export function questionForm(
  questions: readonly Question[],
  toolCallId?: string,
): ElicitationAsk {
  const properties: Record<string, Record<string, unknown>> = {};
  questions.forEach((q, i) => {
    const choices = q.options.map((o) => ({
      const: o.label,
      title: o.description ? `${o.label} — ${o.description}` : o.label,
    }));
    properties[`q${i}`] = q.multiSelect
      ? {
          type: "array",
          ...(q.header ? { title: q.header } : {}),
          description: q.question,
          items: { anyOf: choices },
        }
      : {
          type: "string",
          ...(q.header ? { title: q.header } : {}),
          description: q.question,
          oneOf: choices,
        };
    properties[`q${i}_other`] = {
      type: "string",
      title: "Other",
      description: "Your own answer instead",
    };
  });
  const only = questions.length === 1 ? questions[0] : undefined;
  return {
    message: only ? only.question : "Claude has some questions",
    requestedSchema: { type: "object", properties },
    ...(toolCallId ? { toolCallId } : {}),
  };
}

/**
 * The form's answer as `canUseTool`'s result. Accepting fills `answers`,
 * keyed by question text, multi-select labels joined with ", " (verified
 * shape); an "Other" text wins over the choice. A question left blank is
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
  const annotations: Record<string, { unanswered: "skipped" }> = {};
  questions.forEach((q, i) => {
    const other = answer.content[`q${i}_other`];
    const picked = answer.content[`q${i}`];
    const text =
      typeof other === "string" && other.trim()
        ? other.trim()
        : Array.isArray(picked)
          ? picked.filter((x) => typeof x === "string").join(", ")
          : typeof picked === "string"
            ? picked
            : "";
    if (text) answers[q.question] = text;
    else annotations[q.question] = { unanswered: "skipped" };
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
