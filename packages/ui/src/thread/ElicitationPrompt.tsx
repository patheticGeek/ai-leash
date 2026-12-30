import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
} from "@ai-leash/core/types";
import type { ISODateString } from "@astryxdesign/core/Calendar";
import { DateInput } from "@astryxdesign/core/DateInput";
import {
  DateTimeInput,
  type ISODateTimeString,
} from "@astryxdesign/core/DateTimeInput";
import { IconButton } from "@astryxdesign/core/IconButton";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { QuestionMark, X } from "lucide-react";
import {
  type Ref,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ChoiceField,
  collectAnswers,
  type ElicitationField,
  type ElicitationQuestion,
  type ElicitationStep,
  elicitationFields,
  elicitationQuestion,
  elicitationSteps,
  type InputField,
} from "./elicitationForm";
import OptionPreview from "./OptionPreview";
import PromptCard, { PromptButton, type PromptQueue } from "./PromptCard";
import { TouchPromptsContext } from "./promptContext";
import { isInPromptScope } from "./promptFocus";
import {
  currentPromptIndex,
  MAX_NUMBERED_OPTIONS,
  stepPromptIndex,
} from "./promptKeys";
import QuestionOptions, { type QuestionOptionsHandle } from "./QuestionOptions";

// Room for a preview beside the options.
const WIDE = "@container question (min-width: 600px)";

const styles = stylex.create({
  // What's wrong with the answer (the field status a RadioList would have
  // drawn).
  errorText: { color: colorVars["--color-text-error"] },
  // A long question scrolls inside the card rather than pushing the dock up
  // past the top of the panel; where you type and the buttons stay in view.
  body: {
    maxHeight: "50vh",
    containerType: "inline-size",
    containerName: "question",
  },
  // Agents' text is plain, not Markdown: keep its line breaks (a blank
  // line shows as a paragraph gap) and wrap it in full.
  multiline: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  answers: {
    display: "grid",
    alignItems: "start",
    gap: spacingVars["--spacing-3"],
    gridTemplateColumns: {
      default: "minmax(0, 1fr)",
      [WIDE]: "minmax(0, 2fr) minmax(0, 3fr)",
    },
  },
  // Beside long options it stays in view as they scroll.
  preview: {
    maxHeight: { default: "min(16rem, 30vh)", [WIDE]: "min(28rem, 40vh)" },
    position: { default: "static", [WIDE]: "sticky" },
    top: 0,
  },
});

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

// A question that isn't a choice, or a choice's "Other" answer: the input
// alone, the card's headline being its label. Enter (Next / Submit) is the
// prompt's own key (`PromptCard`), so nothing here handles it.
function FieldInput({
  field,
  label,
  placeholder,
  value,
  error,
  onChange,
}: {
  field: InputField;
  label: string;
  placeholder?: string;
  value: string[];
  error: string | undefined;
  onChange: (value: string[]) => void;
}) {
  const isTouch = useContext(TouchPromptsContext);
  return inputControl(
    field,
    value,
    {
      label,
      isLabelHidden: true,
      isRequired: field.required,
      status: error ? { type: "error", message: error } : undefined,
      width: "100%",
      // The prompt's compact size.
      size: isTouch ? "lg" : "sm",
    },
    placeholder,
    (v) => onChange(v === undefined || v === "" ? [] : [v]),
  );
}

// A text, number or date question's input, its label hidden.
function inputControl(
  field: InputField,
  current: string[],
  common: {
    label: string;
    isLabelHidden: boolean;
    isRequired: boolean;
    status: { type: "error"; message: string } | undefined;
    width: string;
    size: "sm" | "lg";
  },
  placeholder: string | undefined,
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
          placeholder={placeholder}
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

// Nothing picked, ticked or typed.
function isUnanswered({ field, other }: ElicitationStep, values: Values) {
  return [field, other].every(
    (f) => !f || !(values[f.name] ?? []).some((v) => v.trim() !== ""),
  );
}

// A question's words and, for a choice, its options with the preview of the
// one picked, else of the one focused. Everything that can run long, so it's
// what scrolls. Keyed by step.
function QuestionBody({
  question,
  field,
  picked,
  onPick,
  optionsRef,
}: {
  question: ElicitationQuestion;
  field: ChoiceField | undefined;
  picked: number[];
  onPick: (index: number) => void;
  optionsRef: Ref<QuestionOptionsHandle>;
}) {
  const [focused, setFocused] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const choices = field?.choices ?? [];
  const lines = Math.max(
    0,
    ...choices.map((c) => c.preview?.trimEnd().split("\n").length ?? 0),
  );
  const shown =
    (field?.multiple ? focused : (picked[0] ?? focused)) ??
    choices.findIndex((c) => c.preview !== undefined);

  // A long list scrolls to the option a key picked, once one is: the question
  // is what's in view first.
  const last = picked[picked.length - 1];
  const previousRef = useRef(last);
  useEffect(() => {
    if (last === previousRef.current) return;
    previousRef.current = last;
    const body = bodyRef.current;
    if (last === undefined || !body) return;
    const row = body.querySelector(`[data-row-id="${last}"]`);
    // The option wins when both don't fit.
    for (const el of [body.querySelector('[role="region"]'), row]) {
      el?.scrollIntoView({ block: "nearest" });
    }
  }, [last]);

  const options = field && (
    <QuestionOptions
      label={question.headline}
      choices={choices}
      isMultiple={field.multiple}
      picked={picked}
      onPick={onPick}
      onFocusOption={setFocused}
      handleRef={optionsRef}
    />
  );
  return (
    <VStack ref={bodyRef} gap={3} isScrollable xstyle={styles.body}>
      <VStack gap={1}>
        <Text size="lg" xstyle={styles.multiline}>
          {question.headline}
        </Text>
        {question.help.map((text) => (
          <Text
            key={text}
            size="sm"
            color="secondary"
            xstyle={styles.multiline}
          >
            {text}
          </Text>
        ))}
        {/* Says what the pane is, and that it changes: before a pick it shows
            the first one. */}
        {lines > 0 && (
          <Text size="sm" color="secondary">
            Pick an option to see its preview
          </Text>
        )}
      </VStack>
      {lines > 0 ? (
        <VStack xstyle={styles.answers}>
          {options}
          <OptionPreview
            label={choices[shown]?.title ?? ""}
            preview={choices[shown]?.preview}
            lines={lines}
            xstyle={styles.preview}
          />
        </VStack>
      ) : (
        options
      )}
    </VStack>
  );
}

// One form, one property per step (a choice's "Other" box shares its step, see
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
  // The same, up to date within one event: a number box hands over what was
  // typed on the very Enter that goes on.
  const latestRef = useRef(values);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const isTouch = useContext(TouchPromptsContext);

  const step = steps[stepIndex];
  const isLast = stepIndex === steps.length - 1;
  const question = elicitationQuestion(request, steps, stepIndex);
  const choiceField = step?.field.kind === "choice" ? step.field : undefined;
  const optionsRef = useRef<QuestionOptionsHandle>(null);
  const picked = (choiceField?.choices ?? []).flatMap((c, i) =>
    (values[step?.field.name ?? ""] ?? []).includes(c.value) ? [i] : [],
  );

  // Focus the step's field: when the form appears (after `PromptCard` has
  // focused itself: child effects run first) and on each new step. A choice
  // leaves focus on the card, whose keys pick and move into the options. Not
  // while the user's typing elsewhere: then focus is outside the card and
  // stays there.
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
    const field = choiceField
      ? null
      : body.querySelector<HTMLElement>("input, textarea");
    (field ?? card).focus({ preventScroll: true });
  }, [stepIndex]);

  function setValue(name: string, value: string[]) {
    const next = { ...latestRef.current, [name]: value };
    // One answer or the other, so what's on screen is what's sent.
    const { field, other, isOtherInstead } = step ?? {};
    if (field && other && isOtherInstead && value.join("").trim()) {
      next[name === other.name ? field.name : other.name] = [];
    }
    latestRef.current = next;
    setValues(next);
    setErrors((prev) => {
      const next = { ...prev };
      delete next[name];
      // "Pick or type an answer" is about both.
      if (step) delete next[step.field.name];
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
      toFormData(steps, latestRef.current, skippedNow),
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
    // Skipping is a choice of its own (the Skip button): an Enter that came too
    // soon mustn't make it.
    if (!step.field.required && isUnanswered(step, latestRef.current)) {
      const missing = !choiceField
        ? "Type an answer, or skip the question."
        : step.other
          ? "Pick or type an answer, or skip the question."
          : "Pick an answer, or skip the question.";
      setErrors((prev) => ({ ...prev, [step.field.name]: missing }));
      return;
    }
    markSkipped(step.field.name, false);
    const unskipped = new Set(skipped);
    unskipped.delete(step.field.name);
    const result = collectAnswers(
      fields,
      toFormData(steps, latestRef.current, unskipped),
    );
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
    const current = latestRef.current[choiceField.name] ?? [];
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
    // A number key from another row: the focus goes with it.
    if (optionsRef.current?.hasFocus()) optionsRef.current.focusOption(i);
  }

  // ↑/↓ on the card itself go into the options: to the one before or after the
  // pick, round both ends, which a one-of question then picks.
  function moveIntoOptions(delta: 1 | -1) {
    if (!choiceField) return;
    const { choices, multiple } = choiceField;
    const at = multiple ? -1 : (picked[0] ?? -1);
    const next =
      at < 0
        ? delta === 1
          ? 0
          : choices.length - 1
        : stepPromptIndex(at, choices.length, delta);
    if (!choices[next]) return;
    if (!multiple) pickChoice(next);
    optionsRef.current?.focusOption(next);
  }

  const isSubAgent = request.ownerThreadId != null;
  const asker = request.agentLabel?.trim();
  const detail = [
    isSubAgent && "from a sub-agent",
    steps.length > 1 && `Question ${stepIndex + 1} of ${steps.length}`,
    question.topic,
  ]
    .filter(Boolean)
    .join(" · ");

  // With nothing to fill in the agent just wants a yes/no.
  const isYesNo = fields.length === 0;
  const answerButton = isYesNo ? (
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
  );
  const skipButton = step && !step.field.required && (
    <PromptButton variant="secondary" label="Skip" onClick={skip} />
  );
  const declineButton = (
    <PromptButton
      variant={isTouch && skipButton ? "ghost" : "secondary"}
      label="Decline"
      tooltip={
        isYesNo ? "Decline to answer (Esc or 2)" : "Decline to answer (Esc)"
      }
      keys="escape"
      onClick={() => onRespond({ action: "decline" })}
    />
  );
  const previousButton = stepIndex > 0 && (
    <PromptButton
      variant="ghost"
      label="Previous"
      onClick={() => setStepIndex(stepIndex - 1)}
    />
  );

  return (
    <PromptCard
      promptId={request.id}
      icon={QuestionMark}
      label={`Question from ${asker ?? "the agent"}`}
      heading={asker ? `${asker} asks` : "Asked you a question"}
      detail={detail || undefined}
      announcement={`${asker ?? (isSubAgent ? "A sub-agent" : "The agent")} asks: ${question.headline} Enter ${fields.length === 0 ? "accepts" : isLast ? "submits" : "goes to the next question"}, Escape declines.`}
      queue={queue}
      optionCount={optionCount}
      onKeyAction={(action) => {
        if (action.type === "refuse") onRespond({ action: "decline" });
        else if (action.type === "option") pickChoice(action.index);
        else if (fields.length === 0) {
          onRespond({ action: "accept", content: {} });
        } else advance();
      }}
      onMove={choiceField ? moveIntoOptions : undefined}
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
        isTouch ? (
          // The answer is by the thumb, and what gives none is beside it.
          <>
            {skipButton || declineButton}
            {answerButton}
            {previousButton}
            {skipButton && declineButton}
          </>
        ) : (
          <>
            {answerButton}
            {skipButton}
            {declineButton}
            {previousButton}
          </>
        )
      }
    >
      <VStack ref={bodyRef} gap={2}>
        <QuestionBody
          key={stepIndex}
          question={question}
          field={choiceField}
          picked={picked}
          onPick={pickChoice}
          optionsRef={optionsRef}
        />
        {step?.field.kind === "input" && (
          <FieldInput
            key={step.field.name}
            field={step.field}
            label={question.headline}
            value={values[step.field.name] ?? []}
            error={errors[step.field.name]}
            onChange={(v) => setValue(step.field.name, v)}
          />
        )}
        {step?.other && (
          <FieldInput
            key={step.other.name}
            field={step.other}
            label={`${question.headline} Another answer`}
            placeholder={
              step.other.name.endsWith("_custom")
                ? (step.other.description ?? step.other.title)
                : "Something else…"
            }
            value={values[step.other.name] ?? []}
            error={errors[step.other.name]}
            onChange={(v) => step.other && setValue(step.other.name, v)}
          />
        )}
        {choiceField && errors[choiceField.name] && (
          <Text size="sm" role="alert" xstyle={styles.errorText}>
            {errors[choiceField.name]}
          </Text>
        )}
      </VStack>
    </PromptCard>
  );
}
