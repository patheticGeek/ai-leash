// A saved call of an agent's question tool, read back as its questions and
// what the user answered. The answers are only in the words the agent's tool
// result puts them in, so everything here is matched against the questions the
// call asked, and a result that doesn't read as expected gives `null`: the row
// then shows the call as it is, like any other.

export interface AnsweredQuestion {
  question: string;
  // Its topic in a word or two, when the call has one.
  topic?: string;
  // `null`: it has none (skipped, declined, or still waiting).
  answer: string | null;
}

export interface QuestionCall {
  // `unanswered`: the agent went on without an answer.
  outcome: "waiting" | "answered" | "declined" | "unanswered";
  // What the questions are for, when the call says so apart from them.
  message?: string;
  questions: AnsweredQuestion[];
}

// What the question tools' rows are called: our adapters' title, the one they
// had before, and the tools' own names.
const QUESTION_CALLS = new Set([
  "Ask you a question",
  "Asking for your input",
  "AskUserQuestion",
  "ask_user",
]);

interface Asked {
  // Its name in the result: the question itself, or its field.
  key: string;
  question: string;
  topic?: string;
  // What the user saw, by the value the result has.
  titles?: Map<string, string>;
}

export function questionCall(call: {
  name: string;
  args: unknown;
  result?: string;
}): QuestionCall | null {
  if (!QUESTION_CALLS.has(call.name) || !isRecord(call.args)) return null;
  const claude = claudeQuestions(call.args);
  const copilot = claude ? null : copilotQuestions(call.args);
  const asked = claude ?? copilot?.asked;
  if (!asked?.length) return null;
  // A question asked twice can't be told apart in the result.
  if (new Set(asked.map((q) => q.key)).size < asked.length) return null;

  const read = (
    outcome: QuestionCall["outcome"],
    answers?: Map<string, string>,
  ): QuestionCall => ({
    outcome,
    ...(copilot?.message ? { message: copilot.message } : {}),
    questions: asked.map(({ key, question, topic, titles }) => {
      const answer = answers?.get(key);
      return {
        question,
        ...(topic ? { topic } : {}),
        answer: answer === undefined ? null : (titles?.get(answer) ?? answer),
      };
    }),
  });

  if (call.result === undefined) return read("waiting");
  const result = call.result.trim();
  if (DECLINED.test(result)) return read("declined");
  if (UNANSWERED.test(result)) return read("unanswered");
  const keys = asked.map((q) => q.key);
  const answers = claude
    ? claudeAnswers(result, keys)
    : copilotAnswers(result, keys);
  return answers ? read("answered", answers) : null;
}

const DECLINED =
  /^(?:Error:\s*)?(?:(?:The )?user (?:declined to answer|dismissed the questions)\.?$|User cancelled\b)/i;
const UNANSWERED =
  /^The user (?:did not answer the questions\.|is not available to respond\b)/;

// Claude's `AskUserQuestion`: `{ questions: [{ question, header, options }] }`.
function claudeQuestions(args: Record<string, unknown>): Asked[] | null {
  if (!Array.isArray(args.questions)) return null;
  const asked: Asked[] = [];
  for (const q of args.questions) {
    if (!isRecord(q)) return null;
    const question = text(q.question);
    if (!question) return null;
    asked.push({ key: question, question, topic: text(q.header) });
  }
  return asked;
}

// `Your questions have been answered: "Q"="A", "Q2"="A2". You can now…`. The
// quotes aren't escaped, so an answer ends where the next known question
// starts, or the sentence after them all.
function claudeAnswers(
  result: string,
  keys: string[],
): Map<string, string> | null {
  const start =
    /^(?:Your questions have been answered|The user answered):\s*/.exec(result);
  if (!start) return null;
  const parts = split(result, start[0].length, keys, (key) => `"${key}"="`);
  if (!parts) return null;
  const answers = new Map<string, string>();
  for (const [key, part, isLast] of parts) {
    // The picked option's preview, which the call has too.
    const end = isLast
      ? /"(?: selected preview:|\. (?:You can now continue|Read the answers carefully|The user skipped))/
      : /"(?: selected preview:[\s\S]*)?,\s*$/;
    const at = part.search(end);
    if (at < 0) return null;
    answers.set(key, part.slice(0, at));
  }
  return answers;
}

// Copilot's `ask_user`: a message and the ACP form its answer goes in.
function copilotQuestions(
  args: Record<string, unknown>,
): { message?: string; asked: Asked[] } | null {
  const message = text(args.message);
  const schema = args.requestedSchema;
  if (!message || !isRecord(schema) || !isRecord(schema.properties)) {
    return null;
  }
  const fields = Object.entries(schema.properties);
  const isOne = fields.length === 1;
  const asked = fields.map(([key, value]): Asked => {
    const field = isRecord(value) ? value : {};
    const title = text(field.title);
    return {
      key,
      question: isOne ? message : (title ?? key),
      topic: isOne && title !== message ? title : undefined,
      titles: optionTitles(field),
    };
  });
  return { message: isOne ? undefined : message, asked };
}

function optionTitles(field: Record<string, unknown>): Map<string, string> {
  const titles = new Map<string, string>();
  for (const option of Array.isArray(field.oneOf) ? field.oneOf : []) {
    if (!isRecord(option)) continue;
    const title = text(option.title);
    if (typeof option.const === "string" && title) {
      titles.set(option.const, title);
    }
  }
  return titles;
}

// `User responded: name=value, name2=value`, or for a single field the value
// alone.
function copilotAnswers(
  result: string,
  keys: string[],
): Map<string, string> | null {
  const start = /^User responded:\s*/.exec(result);
  if (!start) return null;
  const only = keys.length === 1 ? keys[0] : undefined;
  if (only && !result.startsWith(`${only}=`, start[0].length)) {
    const answer = result.slice(start[0].length);
    return answer ? new Map([[only, answer]]) : null;
  }
  const parts = split(result, start[0].length, keys, (key) => `${key}=`);
  if (!parts) return null;
  return new Map(
    parts.map(([key, part, isLast]) => [
      key,
      isLast ? part : part.replace(/,\s*$/, ""),
    ]),
  );
}

// Cuts a result up at its questions: each one's name, what follows it, and
// whether it's the last. `null` when none is there, the first isn't at the
// start, or one is there twice, so that which answer is whose is a guess.
function split(
  result: string,
  from: number,
  keys: string[],
  markOf: (key: string) => string,
): [key: string, part: string, isLast: boolean][] | null {
  const found: { key: string; at: number; end: number }[] = [];
  for (const key of keys) {
    const mark = markOf(key);
    const places: number[] = [];
    for (
      let at = result.indexOf(mark, from);
      at >= 0;
      at = result.indexOf(mark, at + 1)
    ) {
      if (at === from || /,\s*$/.test(result.slice(from, at))) places.push(at);
    }
    if (places.length > 1) return null;
    if (places.length === 1) {
      found.push({ key, at: places[0], end: places[0] + mark.length });
    }
  }
  found.sort((a, b) => a.at - b.at);
  if (found[0]?.at !== from) return null;
  return found.map(({ key, end }, i) => [
    key,
    result.slice(end, found[i + 1]?.at),
    i === found.length - 1,
  ]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
