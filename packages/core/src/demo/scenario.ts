// A demo scenario: recorded threads to replay in the web demo, scene by
// scene. A scene is one thread (plus any side threads and a board) and a
// timeline of steps: what the agent does (`ScriptEvent`, played as a host
// would tell it, `script.ts`) and the user actions a real thread has between
// them (typing, sending, answering a permission prompt, moving a card).
// Scenarios start as real threads exported from the desktop app in debug mode
// (`scenarioFromThread`), trimmed by hand. See `docs/plans/ui-package.md`,
// decision 4.
//
// The format is versioned: a change that old files can't be read with bumps
// `SCENARIO_VERSION`.

import type { BoardColumn } from "../board/board.ts";
import type {
  Attachment,
  PermissionRequest,
  TaskPriority,
  TaskSize,
} from "../types/generated/host.ts";
import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
} from "../types/threads.ts";
import type { ScriptEvent, ScriptEventType } from "./script.ts";

export const SCENARIO_VERSION = 2;

export interface DemoScenario {
  version: typeof SCENARIO_VERSION;
  title: string;
  scenes: DemoScene[];
}

export interface DemoScene {
  id: string;
  title: string;
  // The thread the scene is about: steps without a `thread` are its.
  thread: DemoThreadMeta;
  // Other threads in the scene: opened beside it (`open_side_thread`), or
  // mentioned in it (`mention_thread`).
  sideThreads?: DemoThreadMeta[];
  // The board's cards, for `move_card`.
  board?: DemoCard[];
  // The terminals and Browser tabs its messages mention
  // (`@terminal:<handle>`, `@browser:<handle>`), for their chips' names.
  tabs?: DemoTab[];
  // How long the scene lasts, when longer than its steps (to hold its end
  // on screen). Defaults to when its last step finishes.
  duration?: number;
  // In order of `at` (`parseScenario` sorts them, keeping the file's order
  // for steps at the same time).
  steps: DemoStep[];
}

export interface DemoThreadMeta {
  id: string;
  title: string;
  // The project's name, the agent and model it ran with: what the thread's
  // chrome shows.
  project?: string;
  agent?: string;
  model?: string;
}

// A handle is the start of the id, as in the app (`tabHandle`).
export interface DemoTab {
  id: string;
  kind: "terminal" | "browser";
  title: string;
  // A Browser tab's page.
  address?: string;
}

export interface DemoCard {
  id: string;
  number: number;
  title: string;
  status: BoardColumn;
  priority?: TaskPriority;
  // Its size, as a task's.
  size?: TaskSize;
  // The id of its epic, which the app knows the title and colour of.
  epic?: string;
  // The thread working on it, one of the scene's: the card shows a running
  // turn there.
  thread?: string;
}

// Things the app shows that aren't in a thread: a permission prompt
// and a form the agent wants filled in.
export type DemoPromptEvent =
  | { type: "permission_request"; payload: PermissionRequest }
  | { type: "elicitation_request"; payload: ElicitationRequestPayload };

export type DemoEvent = ScriptEvent | DemoPromptEvent;

export type UserAction =
  // Types `text` into the thread's composer, `cps` characters a second.
  | { type: "type"; text: string; cps?: number }
  // Sends what the composer holds, as the user's message.
  | { type: "send"; attachments?: Attachment[] }
  // Drags another of the scene's threads (`mention`) from the nav panel onto
  // the composer, `ms` in all. Dropped, it writes its `@thread:<handle> `.
  | { type: "mention_thread"; mention: string; ms?: number }
  // Picks an option of the reply's `choices` block, by the message it sends.
  | { type: "pick_choice"; message: string }
  | { type: "answer_permission"; approved: boolean }
  | { type: "answer_elicitation"; answer: ElicitationAnswer }
  // Moves a board card to a column, at `index` in it (default: last).
  | { type: "move_card"; card: string; to: BoardColumn; index?: number }
  // Starts a card's task: it moves to In progress with `thread`, one of the
  // scene's, working on it.
  | { type: "start_task"; card: string; thread: string }
  // Opens the "Worked for" row of the thread's last finished turn, or folds
  // it.
  | { type: "open_work"; open: boolean }
  // Opens the composer's model picker, or searches it when it's open, for
  // `query` (default: nothing typed). `pick_model` closes it.
  | { type: "open_model_picker"; query?: string }
  // Picks what answers the thread's next message: its `agent` and `model`.
  | { type: "pick_model"; agent: string; model: string }
  // Opens the handoff note on the thread's last agent switch, or folds it.
  | { type: "open_handoff"; open: boolean }
  // Opens a changed file in the Diff tab, by its path in the checkout.
  | { type: "open_diff"; path: string }
  // Opens the comment form under a line (or lines) of that file as it is now,
  // and types `text` into it.
  | {
      type: "write_comment";
      path: string;
      startLine: number;
      endLine?: number;
      text: string;
      cps?: number;
    }
  // Saves what the form holds as a draft review comment.
  | { type: "save_comment" }
  // Sends the draft comments as one message, with what the composer holds as
  // the overall note.
  | { type: "send_review" }
  // Opens one of the scene's side threads beside the main one; null closes
  // it.
  | { type: "open_side_thread"; thread: string | null }
  // Goes to one of the scene's threads in the centre; null is back to its own.
  | { type: "open_thread"; thread: string | null }
  // Selects `text` in the thread's transcript, as if to quote it; null
  // clears the selection.
  | { type: "select_text"; text: string | null }
  // The user picks up their phone, on a feed of videos, and keeps it to the
  // scene's end. What a thread asks takes it over (the distraction killer).
  | { type: "open_phone" }
  // Swipes that feed on to its next video.
  | { type: "scroll_phone" }
  | { type: "open_palette"; query?: string }
  | { type: "close_palette" };

export type UserActionType = UserAction["type"];

// `at`: ms from the scene's start; negative for what happened before it, which
// the scene opens on (a turn already under way, with its real age). `thread`: which thread it's for, by id:
// the scene's own (the default), a side thread, or (for an event) a
// sub-agent's, by the `threadId` its `sub_agent_start` gave it.
export type DemoStep =
  | { at: number; kind: "event"; event: DemoEvent; thread?: string }
  | { at: number; kind: "user"; action: UserAction; thread?: string };

// Typing speed when a `type` step doesn't say.
export const DEFAULT_CPS = 40;

export function typingMs(action: { text: string; cps?: number }): number {
  return Math.ceil((action.text.length / (action.cps ?? DEFAULT_CPS)) * 1000);
}

// How long a `mention_thread` drag takes when it doesn't say, and how much of
// it is the way to the composer; the rest is spent over it.
export const DEFAULT_DRAG_MS = 2000;
export const DRAG_OVER_FROM = 0.6;

// When a step is over: typing and dragging take their time, the rest is
// instant.
export function stepEnd(step: DemoStep): number {
  if (step.kind !== "user") return step.at;
  const { action } = step;
  if (action.type === "type" || action.type === "write_comment") {
    return step.at + typingMs(action);
  }
  if (action.type === "mention_thread") {
    return step.at + (action.ms ?? DEFAULT_DRAG_MS);
  }
  return step.at;
}

export function sceneDuration(scene: DemoScene): number {
  let end = scene.duration ?? 0;
  for (const step of scene.steps) end = Math.max(end, stepEnd(step));
  return end;
}

// ---------------------------------------------------------------------------
// Validation: `parseScenario` checks a scenario read from JSON and says
// where it's wrong (`scenes[0].steps[3].event.type: …`).

export class ScenarioError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "ScenarioError";
    this.path = path;
  }
}

type Json = Record<string, unknown>;

const TASK_STATUSES: readonly BoardColumn[] = [
  "backlog",
  "todo",
  "in_progress",
  "review",
  "done",
];

const TASK_PRIORITIES: readonly TaskPriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
];

const TASK_SIZES: readonly TaskSize[] = ["xs", "s", "m", "l", "xl"];

// What each event's payload must look like, as far as replaying it needs:
// its kind, and an object's required fields.
type FieldKind = "string" | "number" | "boolean" | "object" | "present";
type PayloadShape =
  | "string"
  | "null"
  | "object|null"
  | { [field: string]: FieldKind };

const PAYLOADS: Record<DemoEvent["type"], PayloadShape> = {
  thinking: "string",
  chunk: "string",
  message_break: "null",
  status: "string",
  attachment: { id: "string", kind: "string", name: "string" },
  tool_call: { callId: "string", name: "string", arguments: "present" },
  tool_call_update: { callId: "string" },
  tool_output: { callId: "string", output: "string" },
  tool_result: { callId: "string", result: "string" },
  sub_agent_start: {
    callId: "string",
    threadId: "string",
    description: "string",
    prompt: "string",
    model: "string",
  },
  plan: { planId: "string" },
  compaction: {},
  agent_switch: { from: "object", to: "object" },
  usage: { promptTokens: "number", completionTokens: "number" },
  user_message: "string",
  agent_message: { fromThreadId: "string", text: "string" },
  turn_start: "null",
  turn_report: {},
  done: "null",
  error: "string",
  rate_limit: "object|null",
  note: { fromThreadId: "string", text: "string" },
  title: "string",
  permission_request: {
    id: "string",
    threadId: "string",
    kind: "string",
    title: "string",
    detail: "string",
  },
  elicitation_request: { id: "string", message: "string", schema: "object" },
};

const USER_ACTION_TYPES: readonly UserActionType[] = [
  "type",
  "send",
  "mention_thread",
  "pick_choice",
  "answer_permission",
  "answer_elicitation",
  "move_card",
  "start_task",
  "open_work",
  "open_model_picker",
  "pick_model",
  "open_handoff",
  "open_diff",
  "write_comment",
  "save_comment",
  "send_review",
  "open_side_thread",
  "open_thread",
  "select_text",
  "open_phone",
  "scroll_phone",
  "open_palette",
  "close_palette",
];

// What a sub-agent's own thread shows. Its prompt starts it, as
// `sub_agent_start` says.
const SUB_AGENT_TYPES = new Set<string>([
  "thinking",
  "chunk",
  "message_break",
  "status",
  "tool_call",
  "tool_call_update",
  "tool_output",
  "tool_result",
  "plan",
  "compaction",
  // What its parent sent it to continue it (`message_sub_agent`).
  "user_message",
  "done",
] satisfies ScriptEventType[]);

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function shown(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  return typeof v === "object" ? "an object" : JSON.stringify(v);
}

function fieldMatches(v: unknown, kind: FieldKind): boolean {
  switch (kind) {
    case "present":
      return v !== undefined;
    case "object":
      return isObject(v);
    default:
      return typeof v === kind;
  }
}

function payloadMatches(v: unknown, shape: PayloadShape, path: string) {
  if (typeof shape === "object") {
    if (!isObject(v)) {
      throw new ScenarioError(path, `expected an object, got ${shown(v)}`);
    }
    for (const [field, kind] of Object.entries(shape)) {
      if (!fieldMatches(v[field], kind)) {
        throw new ScenarioError(
          `${path}.${field}`,
          `expected ${kind === "present" ? "a value" : kind}, got ${shown(v[field])}`,
        );
      }
    }
    return;
  }
  const ok = shape
    .split("|")
    .some((kind) =>
      kind === "null"
        ? v === null
        : kind === "object"
          ? isObject(v)
          : typeof v === kind,
    );
  if (!ok) throw new ScenarioError(path, `expected ${shape}, got ${shown(v)}`);
}

function str(o: Json, key: string, path: string, optional = false) {
  const v = o[key];
  if (v === undefined && optional) return;
  if (typeof v !== "string") {
    throw new ScenarioError(
      `${path}.${key}`,
      `expected a string, got ${shown(v)}`,
    );
  }
  if (!optional && v.length === 0 && (key === "id" || key === "type")) {
    throw new ScenarioError(`${path}.${key}`, "must not be empty");
  }
}

function num(o: Json, key: string, path: string, optional = false) {
  const v = o[key];
  if (v === undefined && optional) return;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
    throw new ScenarioError(
      `${path}.${key}`,
      `expected a number ≥ 0, got ${shown(v)}`,
    );
  }
}

function oneOf(
  o: Json,
  key: string,
  values: readonly string[],
  path: string,
  optional = false,
) {
  const v = o[key];
  if (v === undefined && optional) return;
  if (!values.includes(v as string)) {
    throw new ScenarioError(
      `${path}.${key}`,
      `expected one of ${values.join(", ")}, got ${shown(v)}`,
    );
  }
}

function threadMeta(v: unknown, path: string): DemoThreadMeta {
  if (!isObject(v)) {
    throw new ScenarioError(path, `expected an object, got ${shown(v)}`);
  }
  str(v, "id", path);
  str(v, "title", path);
  for (const key of ["project", "agent", "model"]) str(v, key, path, true);
  return v as unknown as DemoThreadMeta;
}

function card(v: unknown, path: string): DemoCard {
  if (!isObject(v)) {
    throw new ScenarioError(path, `expected an object, got ${shown(v)}`);
  }
  str(v, "id", path);
  num(v, "number", path);
  str(v, "title", path);
  oneOf(v, "status", TASK_STATUSES, path);
  oneOf(v, "priority", TASK_PRIORITIES, path, true);
  oneOf(v, "size", TASK_SIZES, path, true);
  str(v, "epic", path, true);
  str(v, "thread", path, true);
  return v as unknown as DemoCard;
}

function event(v: unknown, path: string): DemoEvent {
  if (!isObject(v)) {
    throw new ScenarioError(path, `expected an object, got ${shown(v)}`);
  }
  const type = v.type;
  if (typeof type !== "string" || !Object.hasOwn(PAYLOADS, type)) {
    throw new ScenarioError(
      `${path}.type`,
      `unknown event type ${shown(type)}`,
    );
  }
  payloadMatches(
    v.payload,
    PAYLOADS[type as DemoEvent["type"]],
    `${path}.payload`,
  );
  return v as unknown as DemoEvent;
}

function hasThread(scene: DemoScene, id: unknown): boolean {
  return [scene.thread, ...(scene.sideThreads ?? [])].some((t) => t.id === id);
}

function tab(v: unknown, path: string): DemoTab {
  if (!isObject(v)) {
    throw new ScenarioError(path, `expected an object, got ${shown(v)}`);
  }
  str(v, "id", path);
  oneOf(v, "kind", ["terminal", "browser"], path);
  str(v, "title", path);
  str(v, "address", path, true);
  return v as unknown as DemoTab;
}

function cardOf(v: Json, path: string, scene: DemoScene) {
  str(v, "card", path);
  if (!scene.board?.some((c) => c.id === v.card)) {
    throw new ScenarioError(
      `${path}.card`,
      `no card ${shown(v.card)} on the scene's board`,
    );
  }
}

function lineNumber(v: Json, key: string, path: string, least: number) {
  const line = v[key];
  if (!Number.isInteger(line) || (line as number) < least) {
    throw new ScenarioError(
      `${path}.${key}`,
      `expected a line number ≥ ${least}, got ${shown(line)}`,
    );
  }
}

// `thread`: the one the step is for.
function action(
  v: unknown,
  path: string,
  scene: DemoScene,
  thread: string,
): UserAction {
  if (!isObject(v)) {
    throw new ScenarioError(path, `expected an object, got ${shown(v)}`);
  }
  const type = v.type as UserActionType;
  if (!USER_ACTION_TYPES.includes(type)) {
    throw new ScenarioError(
      `${path}.type`,
      `unknown action ${shown(v.type)}, expected one of ${USER_ACTION_TYPES.join(", ")}`,
    );
  }
  switch (type) {
    case "type":
      str(v, "text", path);
      num(v, "cps", path, true);
      if (v.cps === 0) throw new ScenarioError(`${path}.cps`, "must be > 0");
      break;
    case "send":
      if (v.attachments !== undefined && !Array.isArray(v.attachments)) {
        throw new ScenarioError(`${path}.attachments`, "expected an array");
      }
      break;
    case "mention_thread":
      if (!hasThread(scene, v.mention)) {
        throw new ScenarioError(
          `${path}.mention`,
          `no thread ${shown(v.mention)} in the scene`,
        );
      }
      if (v.mention === thread) {
        throw new ScenarioError(
          `${path}.mention`,
          "a thread can't mention itself",
        );
      }
      num(v, "ms", path, true);
      if (v.ms === 0) throw new ScenarioError(`${path}.ms`, "must be > 0");
      break;
    case "pick_choice":
      str(v, "message", path);
      break;
    case "answer_permission":
      if (typeof v.approved !== "boolean") {
        throw new ScenarioError(`${path}.approved`, "expected a boolean");
      }
      break;
    case "answer_elicitation": {
      const answer = v.answer;
      if (
        !isObject(answer) ||
        !["accept", "decline", "cancel"].includes(answer.action as string)
      ) {
        throw new ScenarioError(
          `${path}.answer`,
          'expected { action: "accept" | "decline" | "cancel" }',
        );
      }
      break;
    }
    case "move_card":
      cardOf(v, path, scene);
      oneOf(v, "to", TASK_STATUSES, path);
      num(v, "index", path, true);
      break;
    case "start_task":
      cardOf(v, path, scene);
      if (!hasThread(scene, v.thread)) {
        throw new ScenarioError(
          `${path}.thread`,
          `no thread ${shown(v.thread)} in the scene`,
        );
      }
      break;
    case "open_model_picker":
      str(v, "query", path, true);
      break;
    case "pick_model":
      str(v, "agent", path);
      str(v, "model", path);
      break;
    case "open_work":
    case "open_handoff":
      if (typeof v.open !== "boolean") {
        throw new ScenarioError(`${path}.open`, "expected a boolean");
      }
      break;
    case "open_diff":
      str(v, "path", path);
      break;
    case "write_comment":
      str(v, "path", path);
      lineNumber(v, "startLine", path, 1);
      if (v.endLine !== undefined) {
        lineNumber(v, "endLine", path, v.startLine as number);
      }
      str(v, "text", path);
      num(v, "cps", path, true);
      if (v.cps === 0) throw new ScenarioError(`${path}.cps`, "must be > 0");
      break;
    case "save_comment":
    case "send_review":
      break;
    case "open_side_thread":
      if (
        v.thread !== null &&
        !scene.sideThreads?.some((t) => t.id === v.thread)
      ) {
        throw new ScenarioError(
          `${path}.thread`,
          `no side thread ${shown(v.thread)} in the scene`,
        );
      }
      break;
    case "open_thread":
      if (v.thread !== null && !hasThread(scene, v.thread)) {
        throw new ScenarioError(
          `${path}.thread`,
          `no thread ${shown(v.thread)} in the scene`,
        );
      }
      break;
    case "select_text":
      if (v.text !== null) str(v, "text", path);
      break;
    case "open_palette":
      str(v, "query", path, true);
      break;
    case "open_phone":
    case "scroll_phone":
    case "close_palette":
      break;
  }
  return v as unknown as UserAction;
}

function scene(v: unknown, path: string): DemoScene {
  if (!isObject(v)) {
    throw new ScenarioError(path, `expected an object, got ${shown(v)}`);
  }
  str(v, "id", path);
  str(v, "title", path);
  const main = threadMeta(v.thread, `${path}.thread`);
  if (v.sideThreads !== undefined && !Array.isArray(v.sideThreads)) {
    throw new ScenarioError(`${path}.sideThreads`, "expected an array");
  }
  const sideThreads = (v.sideThreads as unknown[] | undefined)?.map((t, i) =>
    threadMeta(t, `${path}.sideThreads[${i}]`),
  );
  const threadIds = new Set([main.id]);
  sideThreads?.forEach((t, i) => {
    if (threadIds.has(t.id)) {
      throw new ScenarioError(
        `${path}.sideThreads[${i}].id`,
        `thread ${shown(t.id)} is already in the scene`,
      );
    }
    threadIds.add(t.id);
  });
  if (v.board !== undefined && !Array.isArray(v.board)) {
    throw new ScenarioError(`${path}.board`, "expected an array");
  }
  const board = (v.board as unknown[] | undefined)?.map((c, i) =>
    card(c, `${path}.board[${i}]`),
  );
  board?.forEach((c, i) => {
    if (c.thread !== undefined && !threadIds.has(c.thread)) {
      throw new ScenarioError(
        `${path}.board[${i}].thread`,
        `no thread ${shown(c.thread)} in the scene`,
      );
    }
  });
  if (v.tabs !== undefined && !Array.isArray(v.tabs)) {
    throw new ScenarioError(`${path}.tabs`, "expected an array");
  }
  (v.tabs as unknown[] | undefined)?.forEach((t, i) => {
    tab(t, `${path}.tabs[${i}]`);
  });
  num(v, "duration", path, true);
  if (!Array.isArray(v.steps)) {
    throw new ScenarioError(`${path}.steps`, "expected an array");
  }
  const out: DemoScene = {
    ...(v as unknown as DemoScene),
    thread: main,
    ...(sideThreads ? { sideThreads } : {}),
    ...(board ? { board } : {}),
    steps: [],
  };
  // Sub-agents' threads: named by a `sub_agent_start`, anywhere in the scene.
  const subAgents = new Set<string>();
  for (const s of v.steps as unknown[]) {
    if (!isObject(s) || !isObject(s.event)) continue;
    const e = s.event;
    if (e.type === "sub_agent_start" && isObject(e.payload)) {
      subAgents.add(String(e.payload.threadId));
    }
  }
  const steps = (v.steps as unknown[]).map((s, i): DemoStep => {
    const at = `${path}.steps[${i}]`;
    if (!isObject(s)) {
      throw new ScenarioError(at, `expected an object, got ${shown(s)}`);
    }
    if (typeof s.at !== "number" || !Number.isFinite(s.at)) {
      throw new ScenarioError(
        `${at}.at`,
        `expected a number, got ${shown(s.at)}`,
      );
    }
    str(s, "thread", at, true);
    const thread = s.thread as string | undefined;
    if (s.kind === "event") {
      const e = event(s.event, `${at}.event`);
      if (
        thread !== undefined &&
        !threadIds.has(thread) &&
        !(subAgents.has(thread) && SUB_AGENT_TYPES.has(e.type))
      ) {
        throw new ScenarioError(
          `${at}.thread`,
          subAgents.has(thread)
            ? `a sub-agent's thread takes no ${e.type} events`
            : `no thread or sub-agent ${shown(thread)} in the scene`,
        );
      }
      return s as unknown as DemoStep;
    }
    if (s.kind === "user") {
      action(s.action, `${at}.action`, out, thread ?? main.id);
      if (thread !== undefined && !threadIds.has(thread)) {
        throw new ScenarioError(
          `${at}.thread`,
          `no thread ${shown(thread)} in the scene`,
        );
      }
      return s as unknown as DemoStep;
    }
    throw new ScenarioError(
      `${at}.kind`,
      `expected "event" or "user", got ${shown(s.kind)}`,
    );
  });
  // Stable: steps at the same time keep the file's order.
  out.steps = steps
    .map((step, i) => ({ step, i }))
    .sort((a, b) => a.step.at - b.step.at || a.i - b.i)
    .map(({ step }) => step);
  return out;
}

// Checks that `json` is a scenario this version can play, and returns it
// with each scene's steps in order. Throws a `ScenarioError` naming where
// it's wrong.
export function parseScenario(json: unknown): DemoScenario {
  if (!isObject(json)) {
    throw new ScenarioError(
      "scenario",
      `expected an object, got ${shown(json)}`,
    );
  }
  if (json.version !== SCENARIO_VERSION) {
    throw new ScenarioError(
      "version",
      `unsupported version ${shown(json.version)}, expected ${SCENARIO_VERSION}`,
    );
  }
  str(json, "title", "scenario");
  if (!Array.isArray(json.scenes) || json.scenes.length === 0) {
    throw new ScenarioError("scenes", "expected at least one scene");
  }
  const ids = new Set<string>();
  const scenes = json.scenes.map((s, i) => {
    const parsed = scene(s, `scenes[${i}]`);
    if (ids.has(parsed.id)) {
      throw new ScenarioError(
        `scenes[${i}].id`,
        `scene ${shown(parsed.id)} appears twice`,
      );
    }
    ids.add(parsed.id);
    return parsed;
  });
  return { version: SCENARIO_VERSION, title: json.title as string, scenes };
}
