import type {
  ElicitationContentValue,
  ElicitationEnumOption,
  ElicitationPropertySchema,
  ElicitationRequestPayload,
  ElicitationSchema,
} from "@ai-leash/core/types";

// Turns an ACP elicitation schema into the one-question-per-property form
// `ElicitationPrompt` renders, says which of its texts is each question
// (`elicitationQuestion`), and turns the submitted `FormData` back into the
// typed `content` the protocol expects. Kept apart from the component so the
// mapping (and its validation) has no React in it.

export interface ElicitationChoice {
  value: string;
  title: string;
  description?: string;
  // Text laid out for a monospace font, shown while this is the picked one.
  preview?: string;
}

interface FieldBase {
  name: string;
  title?: string;
  description?: string;
  // The question's topic, when `title` is the question itself.
  header?: string;
  required: boolean;
}

export interface ChoiceField extends FieldBase {
  kind: "choice";
  multiple: boolean;
  // A `boolean` property, shown as Yes/No but answered as true/false.
  isBoolean: boolean;
  choices: ElicitationChoice[];
  defaultValues: string[];
  minItems?: number;
  maxItems?: number;
}

export interface InputField extends FieldBase {
  kind: "input";
  valueType: "string" | "number" | "integer";
  inputType: "text" | "email" | "url" | "date" | "datetime-local" | "number";
  defaultValue?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  min?: number;
  max?: number;
  // The choice this is the "Other" answer to, when the agent says.
  otherFor?: string;
}

export type ElicitationField = ChoiceField | InputField;

const YES_NO: ElicitationChoice[] = [
  { value: "true", title: "Yes" },
  { value: "false", title: "No" },
];

// One of our own fields in a form's `_meta`, when it's there and is text.
function ourText(
  at: { _meta?: unknown },
  field: "preview" | "header" | "otherFor",
): string | undefined {
  const value = ourMeta(at)?.[field];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function ourMeta(at: { _meta?: unknown }): Record<string, unknown> | undefined {
  const meta = at._meta as Record<string, unknown> | null | undefined;
  const ours = meta?.["sh.pgd.ai-leash"];
  return ours && typeof ours === "object"
    ? (ours as Record<string, unknown>)
    : undefined;
}

function toChoices(options: ElicitationEnumOption[]): ElicitationChoice[] {
  return options.map((o) => {
    // How Claude's adapter used to send a label with its description.
    const joined = `${o.const} — `;
    const isJoined = !o.description && o.title.startsWith(joined);
    return {
      value: o.const,
      title: isJoined ? o.const : o.title,
      description: isJoined ? o.title.slice(joined.length) : o.description,
      preview: ourText(o, "preview"),
    };
  });
}

// `datetime-local` inputs work in the user's local time without a zone; the
// protocol's `date-time` format is an RFC 3339 instant, so convert both ways.
function isoToLocalInput(iso: string): string | undefined {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(value: string): string | null {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function fieldFor(
  name: string,
  prop: ElicitationPropertySchema,
  required: boolean,
): ElicitationField {
  const base = {
    name,
    title: prop.title,
    description: prop.description,
    header: ourText(prop, "header"),
    required,
  };

  if (prop.type === "boolean") {
    const def = prop.default;
    return {
      ...base,
      kind: "choice",
      multiple: false,
      isBoolean: true,
      choices: YES_NO,
      defaultValues: typeof def === "boolean" ? [String(def)] : [],
    };
  }

  if (prop.type === "array") {
    const items = prop.items as
      | { enum: string[] }
      | { anyOf: ElicitationEnumOption[] }
      | undefined;
    const choices =
      items && "anyOf" in items
        ? toChoices(items.anyOf)
        : (items?.enum ?? []).map((v) => ({ value: v, title: v }));
    return {
      ...base,
      kind: "choice",
      multiple: true,
      isBoolean: false,
      choices,
      defaultValues: (prop.default as string[] | undefined) ?? [],
      minItems: prop.minItems as number | undefined,
      maxItems: prop.maxItems as number | undefined,
    };
  }

  if (prop.type === "string" && (prop.oneOf || prop.enum)) {
    const choices = prop.oneOf
      ? toChoices(prop.oneOf as ElicitationEnumOption[])
      : (prop.enum as string[]).map((v) => ({ value: v, title: v }));
    const def = prop.default as string | undefined;
    return {
      ...base,
      kind: "choice",
      multiple: false,
      isBoolean: false,
      choices,
      defaultValues: def === undefined ? [] : [def],
    };
  }

  if (prop.type === "number" || prop.type === "integer") {
    return {
      ...base,
      kind: "input",
      valueType: prop.type,
      inputType: "number",
      defaultValue:
        typeof prop.default === "number" ? String(prop.default) : undefined,
      min: prop.minimum as number | undefined,
      max: prop.maximum as number | undefined,
    };
  }

  // A plain string — and the fallback for any property type this client
  // doesn't know, which can at least be answered as text.
  const str = prop as Extract<ElicitationPropertySchema, { type: "string" }>;
  const inputType =
    str.format === "email"
      ? "email"
      : str.format === "uri"
        ? "url"
        : str.format === "date"
          ? "date"
          : str.format === "date-time"
            ? "datetime-local"
            : "text";
  const def = typeof str.default === "string" ? str.default : undefined;
  return {
    ...base,
    kind: "input",
    valueType: "string",
    inputType,
    defaultValue:
      inputType === "datetime-local" && def ? isoToLocalInput(def) : def,
    minLength: str.minLength,
    maxLength: str.maxLength,
    pattern: str.pattern,
    otherFor: ourText(str, "otherFor"),
  };
}

export function elicitationFields(
  schema: ElicitationSchema,
): ElicitationField[] {
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties ?? {}).map(([name, prop]) =>
    fieldFor(name, prop, required.has(name)),
  );
}

// One screen of the form: a question, plus, for a choice, the free-text box
// that rides along under its options. Agents can't put an "Other" escape hatch
// inside an enum, so they send it as its own optional string property right
// after the choice; shown as a step of its own it reads as an unrelated
// question. Grouping is purely layout: `other` still has its own name and its
// own key in the submitted `content`.
export interface ElicitationStep {
  field: ElicitationField;
  other?: InputField;
  // `other` answers instead of the pick, so the form holds one or the other. A
  // multi-select's joins the picks.
  isOtherInstead: boolean;
}

function isFreeText(field: ElicitationField | undefined): field is InputField {
  return (
    field?.kind === "input" &&
    field.valueType === "string" &&
    field.inputType === "text" &&
    !field.required
  );
}

// How a text field belongs to the choice before it. Only one that says so, by
// our `_meta` or by its name (`<choice>_other`, `<choice>_custom`, as adapters
// without it send): any other is a question of its own.
function otherKind(
  choice: ChoiceField,
  next: InputField,
): "instead" | "beside" | null {
  if (next.otherFor !== undefined) {
    return next.otherFor === choice.name ? "instead" : null;
  }
  if (next.name === `${choice.name}_other`) return "instead";
  // Could be a note on the pick, so it never replaces it.
  return next.name === `${choice.name}_custom` ? "beside" : null;
}

export function elicitationSteps(
  fields: ElicitationField[],
): ElicitationStep[] {
  const steps: ElicitationStep[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const next = fields[i + 1];
    const kind =
      field.kind === "choice" && isFreeText(next) && otherKind(field, next);
    if (field.kind === "choice" && isFreeText(next) && kind) {
      steps.push({
        field,
        other: next,
        isOtherInstead: kind === "instead" && !field.multiple,
      });
      i++;
    } else {
      steps.push({ field, isOtherInstead: false });
    }
  }
  return steps;
}

// What a step shows of the agent's words, each once.
export interface ElicitationQuestion {
  // The question: the card's one big line.
  headline: string;
  // A word or two on what it's about, for the card's header line.
  topic?: string;
  // Anything else the agent said, in the order to read it.
  help: string[];
}

// A longer topic doesn't fit the header line, which doesn't wrap.
const MAX_TOPIC = 40;

// What Claude's adapter sent with several questions before it marked the
// message as filler; it also had each question in `description`, under the
// header as `title`.
const OLD_FILLER = "Claude has some questions";

const isAsking = (text: string | undefined) =>
  /\?["')\]]*(\s|$)/.test(text ?? "");

// Texts that read the same but for case, spacing or their last mark.
const sameText = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:?!…]+$/, "");

// Which of a form's texts is the question on step `index`. Agents disagree: a
// form with one question has it in `message`, one with several in each field's
// `title`, or in `description` under a short title.
export function elicitationQuestion(
  { message, schema }: Pick<ElicitationRequestPayload, "message" | "schema">,
  steps: ElicitationStep[],
  index: number,
): ElicitationQuestion {
  const field = steps[index]?.field;
  const { title, description, header } = field ?? {};
  const isFiller =
    ourMeta(schema)?.isMessageFiller === true ||
    (steps.length > 1 && message === OLD_FILLER);
  const intro = isFiller ? undefined : message;
  const isInDescription =
    description !== undefined &&
    (title === undefined ||
      message === OLD_FILLER ||
      (isAsking(description) && !isAsking(title)));
  const own = isInDescription ? description : title;

  const isAlone = steps.length <= 1;
  const headline =
    (isAlone && !(isAsking(own) && !isAsking(intro)) ? intro?.trim() : "") ||
    own?.trim() ||
    schema.title?.trim() ||
    field?.name.replace(/_/g, " ") ||
    message;

  const topic = [header, title].find(
    (t) =>
      t?.trim() &&
      t.length <= MAX_TOPIC &&
      !t.includes("\n") &&
      !isAsking(t) &&
      sameText(t) !== sameText(headline),
  );
  const seen = new Set([headline, topic ?? ""].map(sameText));
  const help: string[] = [];
  for (const text of [
    header,
    title,
    description,
    // About the form as a whole, so said once, on its first question.
    ...(index === 0 ? [schema.title, intro, schema.description] : []),
  ]) {
    if (!text?.trim() || seen.has(sameText(text))) continue;
    seen.add(sameText(text));
    help.push(text.trim());
  }
  return { headline, topic: topic?.trim(), help };
}

export type CollectedAnswers =
  | { ok: true; content: Record<string, ElicitationContentValue> }
  | { ok: false; errors: Record<string, string> };

function plural(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function parseInput(
  field: InputField,
  raw: string,
): { value: ElicitationContentValue } | { error: string } {
  if (field.valueType === "string") {
    if (field.minLength !== undefined && raw.length < field.minLength) {
      return {
        error: `Enter at least ${plural(field.minLength, "character")}.`,
      };
    }
    if (field.maxLength !== undefined && raw.length > field.maxLength) {
      return {
        error: `Enter at most ${plural(field.maxLength, "character")}.`,
      };
    }
    if (field.pattern) {
      try {
        if (!new RegExp(field.pattern, "u").test(raw)) {
          return { error: "That doesn't match the expected format." };
        }
      } catch {
        // An agent-supplied pattern we can't compile shouldn't block the
        // answer — the agent re-validates whatever it gets anyway.
      }
    }
    if (field.inputType === "datetime-local") {
      const iso = localInputToIso(raw);
      return iso ? { value: iso } : { error: "Enter a valid date and time." };
    }
    return { value: raw };
  }

  const n = Number(raw);
  if (!Number.isFinite(n)) return { error: "Enter a number." };
  if (field.valueType === "integer" && !Number.isInteger(n)) {
    return { error: "Enter a whole number." };
  }
  if (field.min !== undefined && n < field.min) {
    return { error: `Must be at least ${field.min}.` };
  }
  if (field.max !== undefined && n > field.max) {
    return { error: `Must be at most ${field.max}.` };
  }
  return { value: n };
}

// Reads the submitted form back into protocol `content`. Skipped (disabled)
// and blank optional questions are left out entirely — per the protocol an
// absent key means "no answer", not an empty one.
export function collectAnswers(
  fields: ElicitationField[],
  data: FormData,
): CollectedAnswers {
  const content: Record<string, ElicitationContentValue> = {};
  const errors: Record<string, string> = {};

  for (const field of fields) {
    if (field.kind === "choice") {
      const picked = data
        .getAll(field.name)
        .filter((v) => typeof v === "string");
      if (picked.length === 0) {
        if (field.required) {
          errors[field.name] = field.multiple
            ? "Choose at least one."
            : "Choose one to continue.";
        }
        continue;
      }
      if (field.multiple) {
        if (field.minItems !== undefined && picked.length < field.minItems) {
          errors[field.name] = `Choose at least ${field.minItems}.`;
        } else if (
          field.maxItems !== undefined &&
          picked.length > field.maxItems
        ) {
          errors[field.name] = `Choose at most ${field.maxItems}.`;
        } else {
          content[field.name] = picked;
        }
        continue;
      }
      const [value] = picked;
      content[field.name] = field.isBoolean ? value === "true" : value;
      continue;
    }

    const raw = data.get(field.name);
    if (typeof raw !== "string" || raw === "") {
      if (field.required) errors[field.name] = "This is required.";
      continue;
    }
    const parsed = parseInput(field, raw);
    if ("error" in parsed) errors[field.name] = parsed.error;
    else content[field.name] = parsed.value;
  }

  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, content };
}
