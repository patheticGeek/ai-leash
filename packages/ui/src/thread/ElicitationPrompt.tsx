import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
} from "@ai-leash/core/types";
import type { ISODateString } from "@astryxdesign/core/Calendar";
import {
  CheckboxList,
  CheckboxListItem,
} from "@astryxdesign/core/CheckboxList";
import { DateInput } from "@astryxdesign/core/DateInput";
import {
  DateTimeInput,
  type ISODateTimeString,
} from "@astryxdesign/core/DateTimeInput";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Kbd } from "@astryxdesign/core/Kbd";
import { List, ListItem } from "@astryxdesign/core/List";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { QuestionMark, X } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  collectAnswers,
  type ElicitationField,
  type ElicitationStep,
  elicitationFields,
  elicitationSteps,
} from "./elicitationForm";
import PromptCard, { PromptButton, type PromptQueue } from "./PromptCard";
import { TouchPromptsContext } from "./promptContext";
import { isInPromptScope } from "./promptFocus";
import {
  currentPromptIndex,
  MAX_NUMBERED_OPTIONS,
  optionKey,
  stepPromptIndex,
} from "./promptKeys";

const styles = stylex.create({
  // A one-of choice's validation message (the field status a RadioList
  // would have drawn).
  errorText: { color: colorVars["--color-text-error"] },
  // A long form scrolls inside the card rather than pushing the dock up
  // past the top of the panel.
  body: {
    maxHeight: "50vh",
  },
  // Agents' text is plain, not Markdown: keep its line breaks (a blank
  // line shows as a paragraph gap) and wrap it in full.
  multiline: { whiteSpace: "pre-wrap" },
});

// Agent-written text (a question, its title, an option's label or
// description) in full: wrapped across as many lines as it needs, `\n` kept
// as line breaks. Inherits the type and colour of where it sits, so as an
// Astryx row's label or description it keeps the row's look — a plain string
// there would be cut to one line with an ellipsis.
function AgentText({ children }: { children: string }) {
  return (
    <Text type="inherit" color="inherit" xstyle={styles.multiline}>
      {children}
    </Text>
  );
}

// A question's title and description above its control, wrapped in full.
// The controls' own `label`/`description` take plain strings that don't keep
// line breaks, so they're hidden (still the control's accessible name) and
// this shows instead.
function FieldHeader({ field }: { field: ElicitationField }) {
  return (
    <VStack gap={0.5}>
      <Text size="sm" color="secondary" xstyle={styles.multiline}>
        {field.title}
      </Text>
      {field.description && (
        <Text size="sm" color="secondary" xstyle={styles.multiline}>
          {field.description}
        </Text>
      )}
    </VStack>
  );
}

export interface ElicitationPromptProps {
  // Every form open for this thread, oldest first. Nothing renders without
  // one.
  requests: ElicitationRequestPayload[];
  // `requestId`: the form on screen, which the user may have stepped to.
  onRespond: (answer: ElicitationAnswer, requestId: string) => void;
  // The last one was answered, so the composer is about to be back: where
  // the app puts the focus.
  onAnswered?: () => void;
}

// Every field's current answer as strings — a choice's picked values, or an
// input's text (empty array for no answer) — the shape `collectAnswers`
// reads back out of form data.
type Values = Record<string, string[]>;

function initialValues(fields: ElicitationField[]): Values {
  return Object.fromEntries(
    fields.map((f) => [
      f.name,
      f.kind === "choice"
        ? f.defaultValues
        : f.defaultValue !== undefined
          ? [f.defaultValue]
          : [],
    ]),
  );
}

// The answers as `FormData`, leaving out skipped steps — a skipped question
// leaves its "Other" text out of the answer too.
function toFormData(
  steps: ElicitationStep[],
  values: Values,
  skipped: ReadonlySet<string>,
): FormData {
  const data = new FormData();
  for (const { field, other } of steps) {
    if (skipped.has(field.name)) continue;
    for (const f of other ? [field, other] : [field]) {
      for (const v of values[f.name] ?? []) data.append(f.name, v);
    }
  }
  return data;
}

// A choice's number key, for the first nine. Plain digits: `kbdKeys` has
// nothing to change in them.
function ChoiceKey({ index }: { index: number }) {
  const isTouch = useContext(TouchPromptsContext);
  const key = isTouch ? null : optionKey(index);
  return key ? <Kbd keys={key} /> : null;
}

// Enter (Next / Submit) is the prompt's own key (`PromptCard`), so no field
// here handles it.
function FieldControl({
  field,
  values,
  error,
  onChange,
  isBare = false,
}: {
  field: ElicitationField;
  values: Values;
  error: string | undefined;
  onChange: (name: string, value: string[]) => void;
  /** A choice's "Other" box: just the input, its hint in the placeholder. */
  isBare?: boolean;
}) {
  const isTouch = useContext(TouchPromptsContext);
  const current = values[field.name] ?? [];
  const status = error ? { type: "error" as const, message: error } : undefined;
  const common = {
    label: field.title,
    isLabelHidden: true,
    isRequired: field.required,
    status,
    width: "100%",
  };
  if (field.kind === "choice") {
    return field.multiple ? (
      <VStack gap={1}>
        <FieldHeader field={field} />
        <CheckboxList
          {...common}
          value={current}
          onChange={(v) => onChange(field.name, v)}
        >
          {field.choices.map((c, i) => (
            <CheckboxListItem
              key={c.value}
              value={c.value}
              label={<AgentText>{c.title}</AgentText>}
              description={
                c.description && <AgentText>{c.description}</AgentText>
              }
              align="first-line"
              endContent={<ChoiceKey index={i} />}
            />
          ))}
        </CheckboxList>
      </VStack>
    ) : (
      // A one-of choice is a list of rows, not radio buttons: the number
      // key leads each row and the picked one takes the selected fill.
      <VStack gap={1}>
        <List
          density={isTouch ? "spacious" : "compact"}
          edge="flush"
          header={<FieldHeader field={field} />}
        >
          {field.choices.map((c, i) => (
            <ListItem
              key={c.value}
              label={<AgentText>{c.title}</AgentText>}
              description={
                c.description && <AgentText>{c.description}</AgentText>
              }
              align="first-line"
              startContent={<ChoiceKey index={i} />}
              isSelected={current[0] === c.value}
              onClick={() => onChange(field.name, [c.value])}
            />
          ))}
        </List>
        {error && (
          <Text size="sm" xstyle={styles.errorText}>
            {error}
          </Text>
        )}
      </VStack>
    );
  }
  const control = inputControl(
    field,
    current,
    // The prompt's compact size (Astryx's `CheckboxList` has one size).
    { ...common, size: isTouch ? "lg" : "sm" },
    isBare,
    (v) => onChange(field.name, v === undefined || v === "" ? [] : [v]),
  );
  return isBare ? (
    control
  ) : (
    <VStack gap={1}>
      <FieldHeader field={field} />
      {control}
    </VStack>
  );
}

// A text, number or date question's input, its label hidden (`FieldHeader`
// shows it).
function inputControl(
  field: Extract<ElicitationField, { kind: "input" }>,
  current: string[],
  common: {
    label: string;
    isLabelHidden: boolean;
    isRequired: boolean;
    status: { type: "error"; message: string } | undefined;
    width: string;
    size: "sm" | "lg";
  },
  isBare: boolean,
  set: (v: string | undefined) => void,
) {
  switch (field.inputType) {
    case "number":
      return (
        <NumberInput
          {...common}
          value={current[0] === undefined ? null : Number(current[0])}
          onChange={(n) => set(Number.isFinite(n) ? String(n) : undefined)}
          min={field.min ?? null}
          max={field.max ?? null}
          step={field.valueType === "integer" ? 1 : null}
        />
      );
    case "date":
      // `collectAnswers` validates the text, so the brands are just casts.
      return (
        <DateInput
          {...common}
          value={current[0] as ISODateString | undefined}
          onChange={set}
        />
      );
    case "datetime-local":
      return (
        <DateTimeInput
          {...common}
          value={current[0] as ISODateTimeString | undefined}
          onChange={set}
        />
      );
    default:
      return (
        <TextInput
          {...common}
          type={field.inputType}
          value={current[0] ?? ""}
          onChange={(v) => set(v)}
          {...(isBare && {
            placeholder: field.description ?? field.title,
          })}
        />
      );
  }
}

// An agent's structured question (ACP `elicitation/create`, form mode), in
// the composer's place on its card surface like `PermissionPrompt` (see
// `PromptCard`). An agent may have several open at once: this steps through
// them (`[`/`]`), one `ElicitationForm` each — stepping away from a form
// drops what was typed into it. The app decides *whether* to render it.
export default function ElicitationPrompt({
  requests: queue,
  onRespond,
  onAnswered,
}: ElicitationPromptProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const index = currentPromptIndex(
    queue.map((r) => r.id),
    selectedId,
  );
  const shown = queue[index] ?? queue[0];
  if (!shown) return null;
  return (
    <ElicitationForm
      key={shown.id}
      request={shown}
      queue={{
        index,
        count: queue.length,
        onStep: (delta) =>
          setSelectedId(
            queue[stepPromptIndex(index, queue.length, delta)]?.id ?? null,
          ),
      }}
      onRespond={(answer) => {
        onRespond(answer, shown.id);
        if (queue.length <= 1) onAnswered?.();
      }}
    />
  );
}

// One form, with the questions rendered by Astryx form controls, one
// property per step (a choice's "Other" box shares its step — see
// `elicitationSteps`). "Decline" (Esc) and the close button map to the
// protocol's two refusals: an explicit "no" versus dismissing without
// choosing.
function ElicitationForm({
  request,
  queue,
  onRespond,
}: {
  request: ElicitationRequestPayload;
  queue: PromptQueue;
  onRespond: (answer: ElicitationAnswer) => void;
}) {
  const fields = useMemo(
    () => elicitationFields(request.schema),
    [request.schema],
  );
  const steps = useMemo(() => elicitationSteps(fields), [fields]);
  const [stepIndex, setStepIndex] = useState(0);
  const [values, setValues] = useState(() => initialValues(fields));
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const isTouch = useContext(TouchPromptsContext);

  const step = steps[stepIndex];
  const isLast = stepIndex === steps.length - 1;
  const isOneOf = step?.field.kind === "choice" && !step.field.multiple;

  // Focus the step's first field: when the form appears (after `PromptCard`
  // has focused itself — child effects run first) and on each new step. A
  // one-of choice leaves focus on the card, whose keys pick: on a row, Enter
  // would pick that row rather than go on. Not while the user's typing
  // elsewhere: then focus is outside the card and stays there.
  const bodyRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: stepIndex is a trigger-only dep — a new step means new fields to focus
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const active = body.ownerDocument.activeElement;
    const card = body.closest<HTMLElement>('[role="region"]');
    if (!card) return;
    const isNowhere = !active || active === body.ownerDocument.body;
    if (isNowhere ? !isInPromptScope(card) : !card.contains(active)) return;
    const field = isOneOf
      ? null
      : body.querySelector<HTMLElement>("input, textarea");
    (field ?? card).focus({ preventScroll: true });
  }, [stepIndex]);

  // A long list scrolls to the choice a key picked.
  const picked = isOneOf ? values[step.field.name]?.[0] : undefined;
  useEffect(() => {
    if (picked === undefined) return;
    bodyRef.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  function setValue(name: string, value: string[]) {
    setValues((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  function markSkipped(name: string, isSkipped: boolean) {
    setSkipped((prev) => {
      const next = new Set(prev);
      if (isSkipped) next.add(name);
      else next.delete(name);
      return next;
    });
  }

  function submit(skippedNow: ReadonlySet<string>) {
    const result = collectAnswers(
      fields,
      toFormData(steps, values, skippedNow),
    );
    if (result.ok) {
      onRespond({ action: "accept", content: result.content });
      return;
    }
    setErrors(result.errors);
    // Jump to the first question with a problem — it may not be the one on
    // screen, since the form shows one at a time.
    const first = steps.findIndex(
      (s) =>
        result.errors[s.field.name] || (s.other && result.errors[s.other.name]),
    );
    if (first >= 0) setStepIndex(first);
  }

  // Next / Submit: the step on screen has to check out before moving on.
  function advance() {
    if (!step) return;
    markSkipped(step.field.name, false);
    const unskipped = new Set(skipped);
    unskipped.delete(step.field.name);
    const result = collectAnswers(fields, toFormData(steps, values, unskipped));
    const names = [step.field.name, step.other?.name].filter(
      (n): n is string => !!n,
    );
    const stepErrors = result.ok
      ? {}
      : Object.fromEntries(
          names.flatMap((n) =>
            result.errors[n] ? [[n, result.errors[n]]] : [],
          ),
        );
    if (Object.keys(stepErrors).length > 0) {
      setErrors((prev) => ({ ...prev, ...stepErrors }));
      return;
    }
    if (isLast) submit(unskipped);
    else setStepIndex(stepIndex + 1);
  }

  function skip() {
    if (!step) return;
    markSkipped(step.field.name, true);
    const withSkip = new Set(skipped).add(step.field.name);
    if (isLast) submit(withSkip);
    else setStepIndex(stepIndex + 1);
  }

  // Number keys pick the step's choices, or Accept / Decline when there's
  // nothing to fill in.
  const choiceField =
    step && step.field.kind === "choice" ? step.field : undefined;
  const optionCount =
    fields.length === 0
      ? 2
      : Math.min(choiceField?.choices.length ?? 0, MAX_NUMBERED_OPTIONS);

  function pickChoice(i: number) {
    if (fields.length === 0) {
      onRespond(
        i === 0 ? { action: "accept", content: {} } : { action: "decline" },
      );
      return;
    }
    const choice = choiceField?.choices[i];
    if (!choiceField || !choice) return;
    const current = values[choiceField.name] ?? [];
    if (!choiceField.multiple) {
      setValue(choiceField.name, [choice.value]);
    } else if (current.includes(choice.value)) {
      setValue(
        choiceField.name,
        current.filter((v) => v !== choice.value),
      );
    } else {
      setValue(choiceField.name, [...current, choice.value]);
    }
  }

  // ↑/↓: the choice before or after the picked one, round both ends.
  function movePick(delta: 1 | -1) {
    if (!choiceField) return;
    const { choices } = choiceField;
    const current = values[choiceField.name]?.[0];
    const at = choices.findIndex((c) => c.value === current);
    const next =
      at < 0
        ? delta === 1
          ? 0
          : choices.length - 1
        : stepPromptIndex(at, choices.length, delta);
    const choice = choices[next];
    if (choice) setValue(choiceField.name, [choice.value]);
  }

  const title = request.schema.title;
  // The header line is one line, so the form's title goes in the body,
  // wrapped in full, and the header just says which question this is.
  const isSubAgent = request.ownerThreadId != null;
  const detail = [
    isSubAgent && "from a sub-agent",
    steps.length > 1 && `Question ${stepIndex + 1} of ${steps.length}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <PromptCard
      promptId={request.id}
      icon={QuestionMark}
      label={
        title ? `Question from the agent: ${title}` : "Question from the agent"
      }
      heading="Asked you a question"
      detail={detail || undefined}
      announcement={`${isSubAgent ? "A sub-agent" : "The agent"} has a question: ${title ?? request.message}. Enter ${fields.length === 0 ? "accepts" : isLast ? "submits" : "goes to the next question"}, Escape declines.`}
      queue={queue}
      optionCount={optionCount}
      onKeyAction={(action) => {
        if (action.type === "refuse") onRespond({ action: "decline" });
        else if (action.type === "option") pickChoice(action.index);
        else if (fields.length === 0) {
          onRespond({ action: "accept", content: {} });
        } else advance();
      }}
      onMove={isOneOf ? movePick : undefined}
      headerEnd={
        // A finger's takeover has its own way out, which leaves the question
        // waiting.
        !isTouch && (
          <IconButton
            variant="ghost"
            size="sm"
            label="Dismiss"
            tooltip="Dismiss without answering"
            icon={<X size={14} />}
            onClick={() => onRespond({ action: "cancel" })}
          />
        )
      }
      actions={
        <>
          {fields.length === 0 ? (
            // Nothing to fill in — the agent just wants a yes/no.
            <PromptButton
              variant="primary"
              label="Accept"
              tooltip="Accept (Enter or 1)"
              keys="enter"
              onClick={() => onRespond({ action: "accept", content: {} })}
            />
          ) : (
            <PromptButton
              variant="primary"
              label={isLast ? "Submit" : "Next"}
              tooltip={isLast ? "Submit (Enter)" : "Next question (Enter)"}
              keys="enter"
              onClick={advance}
            />
          )}
          {step && !step.field.required && (
            <PromptButton variant="secondary" label="Skip" onClick={skip} />
          )}
          <PromptButton
            variant="secondary"
            label="Decline"
            tooltip={
              fields.length === 0
                ? "Decline to answer (Esc or 2)"
                : "Decline to answer (Esc)"
            }
            keys="escape"
            onClick={() => onRespond({ action: "decline" })}
          />
          {stepIndex > 0 && (
            <PromptButton
              variant="ghost"
              label="Previous"
              onClick={() => setStepIndex(stepIndex - 1)}
            />
          )}
        </>
      }
    >
      <VStack ref={bodyRef} gap={2} isScrollable xstyle={styles.body}>
        <VStack gap={0.5}>
          {title && (
            <Text size="sm" color="secondary" xstyle={styles.multiline}>
              {title}
            </Text>
          )}
          <Text size="lg" xstyle={styles.multiline}>
            {request.message}
          </Text>
          {request.schema.description && (
            <Text size="sm" color="secondary" xstyle={styles.multiline}>
              {request.schema.description}
            </Text>
          )}
        </VStack>
        {step && (
          <VStack key={step.field.name} gap={2}>
            <FieldControl
              field={step.field}
              values={values}
              error={errors[step.field.name]}
              onChange={setValue}
            />
            {step.other && (
              <FieldControl
                field={step.other}
                values={values}
                error={errors[step.other.name]}
                onChange={setValue}
                isBare
              />
            )}
          </VStack>
        )}
      </VStack>
    </PromptCard>
  );
}
