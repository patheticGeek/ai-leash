// Plays a `DemoScenario`: applies each scene's steps at their time, the
// events through the same `applyThreadEvent` the desktop app uses, and
// hands every new state to `onState` for the demo's views to show.
//
// Pure: no timers of its own. The caller passes a `DemoClock` (the
// browser's `performance.now` and `setTimeout`, or a fake one in tests).
// A scene's state at a time is a function of the scene and that time
// (`sceneStateAt`), so seeking is deterministic: the player rebuilds from
// the scene's start.

import { threadMentionText } from "../text/mentions.ts";
import {
  splitThreadMentionTokens,
  threadIdsForHandle,
} from "../text/threadMentionTokens.ts";
import type { PanelEntry } from "../transcript/panelEntry.ts";
import type { Entry } from "../transcript/threadEntries.ts";
import {
  applySubAgentEvent,
  applyThreadEvent,
  EMPTY_THREAD_STATE,
  isSubAgentEvent,
  subAgentPromptEntry,
  type ThreadState,
  userEntry,
} from "../transcript/threadEvents.ts";
import type { PermissionRequest } from "../types/generated/threadEvents.ts";
import type {
  Attachment,
  ElicitationRequestPayload,
} from "../types/threads.ts";
import {
  type AnchoredComment,
  formatReview,
  reviewMentions,
} from "../workspace/reviewComments.ts";
import {
  DEFAULT_CPS,
  DEFAULT_DRAG_MS,
  type DemoCard,
  type DemoScenario,
  type DemoScene,
  type DemoStep,
  type DemoThreadMeta,
  DRAG_OVER_FROM,
  sceneDuration,
  type UserAction,
} from "./scenario.ts";

export interface DemoClock {
  // Milliseconds, from any fixed origin.
  now(): number;
  // Calls `fn` after `ms`; the returned function cancels it.
  schedule(fn: () => void, ms: number): () => void;
}

// A review comment on lines of a changed file, by its path in the checkout.
export interface DemoComment {
  path: string;
  startLine: number;
  endLine: number;
  body: string;
}

export interface DemoThreadState {
  meta: DemoThreadMeta;
  state: ThreadState;
  // What the composer shows: typed so far, not sent yet.
  composer: string;
  // A turn is running: from a send (or a message the backend sent) until
  // its `done` or `error`.
  running: boolean;
  // The last finished turn's "Worked for" row is open.
  isWorkOpen: boolean;
  // The last agent switch's handoff note is open.
  isHandoffOpen: boolean;
  // The file last opened in the Diff tab.
  diffPath: string | null;
  // The comment being written there, and the drafts not sent yet.
  comment: DemoComment | null;
  comments: readonly DemoComment[];
}

export interface SceneState {
  // The scene's thread and its side threads, by id.
  threads: Record<string, DemoThreadState>;
  // Sub-agents' transcripts, by `subThreadId`.
  subAgents: Record<string, Entry[]>;
  // The prompts waiting on the user, until a step answers them.
  permission: PermissionRequest | null;
  elicitation: ElicitationRequestPayload | null;
  board: DemoCard[];
  // The side thread open beside the main one.
  sideThread: string | null;
  // The scene's thread shown in the centre; null: its own.
  openThread: string | null;
  // A thread being dragged onto another's composer, until it's dropped.
  drag: ThreadDrag | null;
  // The `choices` option picked in a thread, by its message.
  picked: { thread: string; message: string } | null;
  // The text selected in a thread's transcript.
  selection: { thread: string; text: string } | null;
  // A thread's model picker, while open, with what's typed in it.
  modelPicker: { thread: string; query: string } | null;
  // The command palette, while open, with what's typed in it.
  palette: { query: string } | null;
  // The user's phone, while they hold it: how many videos they've swiped past.
  phone: { swipes: number } | null;
}

export interface ThreadDrag {
  // The thread dragged, and the one whose composer it's going to.
  mention: string;
  thread: string;
  // When it set off, in ms from the scene's start, and how long it takes.
  at: number;
  ms: number;
  // It's over the composer.
  isOver: boolean;
}

interface Typing {
  // Typed into the thread's composer, or into its comment form.
  into: "composer" | "comment";
  base: string;
  text: string;
  cps: number;
  at: number;
}

// A scene's state as built step by step, with any typing still under way.
interface Built {
  scene: SceneState;
  typing: Record<string, Typing>;
  // Until a step after its drop; `scene.drag` is what `view` shows of it.
  drag: ThreadDrag | null;
}

function initialState(scene: DemoScene): Built {
  const threads: Record<string, DemoThreadState> = {};
  for (const meta of [scene.thread, ...(scene.sideThreads ?? [])]) {
    threads[meta.id] = {
      meta,
      state: EMPTY_THREAD_STATE,
      composer: "",
      running: false,
      isWorkOpen: false,
      isHandoffOpen: false,
      diffPath: null,
      comment: null,
      comments: [],
    };
  }
  return {
    scene: {
      threads,
      subAgents: {},
      permission: null,
      elicitation: null,
      board: scene.board ?? [],
      sideThread: null,
      openThread: null,
      drag: null,
      picked: null,
      selection: null,
      modelPicker: null,
      palette: null,
      phone: null,
    },
    typing: {},
    drag: null,
  };
}

function typedChars(typing: Typing, t: number): number {
  // The epsilon keeps a tick scheduled for exactly a character's time
  // from landing a hair short of it.
  const chars = Math.floor(((t - typing.at) * typing.cps) / 1000 + 1e-9);
  return Math.max(0, Math.min(typing.text.length, chars));
}

// The time the next character of `typing` appears, after `t`.
function nextCharAt(typing: Typing, t: number): number | null {
  const next = typedChars(typing, t) + 1;
  if (next > typing.text.length) return null;
  return typing.at + Math.ceil((next * 1000) / typing.cps);
}

function withThread(
  built: Built,
  id: string,
  change: (thread: DemoThreadState) => DemoThreadState,
): Built {
  const thread = built.scene.threads[id];
  return {
    ...built,
    scene: {
      ...built.scene,
      threads: { ...built.scene.threads, [id]: change(thread) },
    },
  };
}

function withTyped(
  thread: DemoThreadState,
  { into, base }: Typing,
  typed: string,
): DemoThreadState {
  const text = base + typed;
  if (into === "composer") return { ...thread, composer: text };
  return {
    ...thread,
    comment: thread.comment && { ...thread.comment, body: text },
  };
}

// Finishes `id`'s typing or the drag to its composer, if any: a step after it
// acts on all of it.
function finishInput(built: Built, id: string): Built {
  const { drag } = built;
  if (drag?.thread === id) {
    return withThread({ ...built, drag: null }, id, (thread) => ({
      ...thread,
      composer: withMention(thread.composer, drag),
    }));
  }
  const typing = built.typing[id];
  if (!typing) return built;
  const { [id]: _, ...rest } = built.typing;
  return withThread({ ...built, typing: rest }, id, (thread) =>
    withTyped(thread, typing, typing.text),
  );
}

// What a drop leaves in the composer.
function withMention(composer: string, { mention }: ThreadDrag): string {
  return `${composer}${threadMentionText(mention)} `;
}

// The threads of the scene that a message `from` one of them mentions, which
// the app reads from the message's own list.
function mentionedThreads(
  scene: SceneState,
  from: string,
  text: string,
): string[] {
  const others = Object.keys(scene.threads).filter((id) => id !== from);
  return splitThreadMentionTokens(text).flatMap((part) =>
    typeof part === "string" ? [] : threadIdsForHandle(part.handle, others),
  );
}

const TURN_STARTS = new Set(["user_message", "agent_message", "turn_start"]);
const TURN_ENDS = new Set(["done", "error"]);

// The turn that just ended with its time on it, where a saved transcript has
// it: on its last reply, or on what opened it when it had none.
function timeTurn(entries: PanelEntry[], now: number): PanelEntry[] {
  let reply = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === "text" && e.role === "assistant") {
      if (reply < 0) reply = i;
    } else if (e.kind === "text" || e.kind === "turn_start") {
      const durationSeconds = Math.round((now - e.time) / 1000);
      const at = reply < 0 ? i : reply;
      return entries.map((entry, index) =>
        index === at && (entry.kind === "text" || entry.kind === "turn_start")
          ? { ...entry, durationSeconds }
          : entry,
      );
    }
  }
  return entries;
}

function moveCard(
  board: DemoCard[],
  action: Extract<UserAction, { type: "move_card" }>,
): DemoCard[] {
  const moving = board.find((c) => c.id === action.card);
  if (!moving) return board;
  const rest = board.filter((c) => c !== moving);
  const column = rest.filter((c) => c.status === action.to);
  const before = column[action.index ?? column.length];
  const at = before
    ? rest.indexOf(before)
    : column.length > 0
      ? rest.indexOf(column[column.length - 1]) + 1
      : rest.length;
  return [
    ...rest.slice(0, at),
    { ...moving, status: action.to },
    ...rest.slice(at),
  ];
}

// The user's message, and the turn it starts; `composer` is what's left there.
function sendMessage(
  built: Built,
  id: string,
  text: string,
  now: number,
  attachments?: Attachment[],
  composer = "",
): Built {
  const entry = {
    ...userEntry(text, now, attachments),
    threads: mentionedThreads(built.scene, id, text),
  };
  return withThread(built, id, (thread) => ({
    ...thread,
    composer,
    running: true,
    state: { ...thread.state, entries: [...thread.state.entries, entry] },
  }));
}

// The drafts as the app sends them (`formatReview`), and the files that go
// with them.
function reviewMessage({ comments, composer }: DemoThreadState) {
  const anchored = comments.map(
    ({ path, startLine, endLine, body }, i): AnchoredComment => ({
      comment: {
        id: String(i),
        path,
        startLine,
        endLine,
        body,
        snippet: "",
        createdAt: 0,
      },
      anchor: { startLine, endLine, outdated: false },
      code: "",
      relPath: path,
    }),
  );
  return {
    text: formatReview(anchored, composer),
    mentions: reviewMentions(anchored),
  };
}

function applyStep(
  built: Built,
  step: DemoStep,
  mainThread: string,
  epoch: number,
): Built {
  const now = epoch + step.at;
  const id = step.thread ?? mainThread;
  if (step.kind === "event") {
    const event = step.event;
    if (event.type === "permission_request") {
      return { ...built, scene: { ...built.scene, permission: event.payload } };
    }
    if (event.type === "elicitation_request") {
      return {
        ...built,
        scene: { ...built.scene, elicitation: event.payload },
      };
    }
    if (!built.scene.threads[id]) {
      // A sub-agent's own stream (`parseScenario` checked it's one).
      if (!isSubAgentEvent(event)) return built;
      const prev = built.scene.subAgents[id] ?? [];
      return {
        ...built,
        scene: {
          ...built.scene,
          subAgents: {
            ...built.scene.subAgents,
            [id]: applySubAgentEvent(prev, event, now),
          },
        },
      };
    }
    let next = withThread(built, id, (thread) => ({
      ...thread,
      meta:
        event.type === "title" && event.payload !== null
          ? { ...thread.meta, title: event.payload }
          : thread.meta,
      state: applyThreadEvent(thread.state, event, now),
      running: TURN_STARTS.has(event.type)
        ? true
        : TURN_ENDS.has(event.type)
          ? false
          : thread.running,
    }));
    if (TURN_ENDS.has(event.type)) {
      next = withThread(next, id, (thread) => ({
        ...thread,
        state: {
          ...thread.state,
          entries: timeTurn(thread.state.entries, now),
        },
      }));
    }
    // A sub-agent's thread starts with its prompt, as the desktop seeds it.
    if (event.type === "sub_agent_start") {
      next = {
        ...next,
        scene: {
          ...next.scene,
          subAgents: {
            ...next.scene.subAgents,
            [event.payload.subThreadId]: [
              subAgentPromptEntry(event.payload, now),
            ],
          },
        },
      };
    }
    return next;
  }

  const action = step.action;
  switch (action.type) {
    case "type": {
      const finished = finishInput(built, id);
      return {
        ...finished,
        typing: {
          ...finished.typing,
          [id]: {
            into: "composer",
            base: finished.scene.threads[id].composer,
            text: action.text,
            cps: action.cps ?? DEFAULT_CPS,
            at: step.at,
          },
        },
      };
    }
    case "send": {
      const finished = finishInput(built, id);
      const text = finished.scene.threads[id].composer;
      return sendMessage(finished, id, text, now, action.attachments);
    }
    case "mention_thread": {
      const finished = finishInput(built, id);
      return {
        ...finished,
        drag: {
          mention: action.mention,
          thread: id,
          at: step.at,
          ms: action.ms ?? DEFAULT_DRAG_MS,
          isOver: false,
        },
      };
    }
    case "pick_choice": {
      // Whatever is in the composer stays there, as in the app.
      const sent = sendMessage(
        built,
        id,
        action.message,
        now,
        undefined,
        built.scene.threads[id].composer,
      );
      return {
        ...sent,
        scene: {
          ...sent.scene,
          picked: { thread: id, message: action.message },
        },
      };
    }
    case "write_comment": {
      const { path, startLine, endLine = startLine, text } = action;
      const opened = withThread(finishInput(built, id), id, (thread) => ({
        ...thread,
        diffPath: path,
        comment: { path, startLine, endLine, body: "" },
      }));
      const cps = action.cps ?? DEFAULT_CPS;
      const typing: Typing = {
        into: "comment",
        base: "",
        text,
        cps,
        at: step.at,
      };
      return { ...opened, typing: { ...opened.typing, [id]: typing } };
    }
    case "save_comment":
      return withThread(finishInput(built, id), id, (thread) => ({
        ...thread,
        comment: null,
        comments: thread.comment
          ? [...thread.comments, thread.comment]
          : thread.comments,
      }));
    case "send_review":
      return withThread(finishInput(built, id), id, (thread) => {
        const { text, mentions } = reviewMessage(thread);
        return {
          ...thread,
          composer: "",
          comments: [],
          running: true,
          state: {
            ...thread.state,
            entries: [
              ...thread.state.entries,
              { ...userEntry(text, now), mentions },
            ],
          },
        };
      });
    case "open_work":
      return withThread(built, id, (thread) => ({
        ...thread,
        isWorkOpen: action.open,
      }));
    case "open_model_picker":
      return {
        ...built,
        scene: {
          ...built.scene,
          modelPicker: { thread: id, query: action.query ?? "" },
        },
      };
    case "pick_model": {
      const { agent, model } = action;
      const picked = withThread(built, id, (thread) => ({
        ...thread,
        meta: { ...thread.meta, agent, model },
      }));
      return { ...picked, scene: { ...picked.scene, modelPicker: null } };
    }
    case "open_handoff":
      return withThread(built, id, (thread) => ({
        ...thread,
        isHandoffOpen: action.open,
      }));
    case "open_diff":
      return withThread(built, id, (thread) => ({
        ...thread,
        diffPath: action.path,
      }));
    case "start_task": {
      const { card, thread } = action;
      const board = built.scene.board.map((c) =>
        c.id === card ? { ...c, thread } : c,
      );
      return {
        ...built,
        scene: {
          ...built.scene,
          board: moveCard(board, {
            type: "move_card",
            card,
            to: "in_progress",
          }),
        },
      };
    }
    case "answer_permission":
      return { ...built, scene: { ...built.scene, permission: null } };
    case "answer_elicitation":
      return { ...built, scene: { ...built.scene, elicitation: null } };
    case "move_card":
      return {
        ...built,
        scene: { ...built.scene, board: moveCard(built.scene.board, action) },
      };
    case "open_side_thread":
      return { ...built, scene: { ...built.scene, sideThread: action.thread } };
    case "open_thread":
      return { ...built, scene: { ...built.scene, openThread: action.thread } };
    case "select_text":
      return {
        ...built,
        scene: {
          ...built.scene,
          selection:
            action.text === null ? null : { thread: id, text: action.text },
        },
      };
    case "open_phone":
      return { ...built, scene: { ...built.scene, phone: { swipes: 0 } } };
    case "scroll_phone": {
      const { phone } = built.scene;
      return {
        ...built,
        scene: {
          ...built.scene,
          phone: phone && { swipes: phone.swipes + 1 },
        },
      };
    }
    case "open_palette":
      return {
        ...built,
        scene: { ...built.scene, palette: { query: action.query ?? "" } },
      };
    case "close_palette":
      return { ...built, scene: { ...built.scene, palette: null } };
  }
}

// When a drag gets over the composer.
const overAt = (drag: ThreadDrag) => drag.at + drag.ms * DRAG_OVER_FROM;

// What's shown at `t`: typing and a drag still under way show as far as
// they've got.
function view(built: Built, t: number): SceneState {
  const { drag } = built;
  const ids = Object.keys(built.typing);
  if (ids.length === 0 && !drag) return built.scene;
  const threads = { ...built.scene.threads };
  for (const id of ids) {
    const typing = built.typing[id];
    threads[id] = withTyped(
      threads[id],
      typing,
      typing.text.slice(0, typedChars(typing, t)),
    );
  }
  if (drag && t >= drag.at + drag.ms) {
    const thread = threads[drag.thread];
    threads[drag.thread] = {
      ...thread,
      composer: withMention(thread.composer, drag),
    };
    return { ...built.scene, threads };
  }
  return {
    ...built.scene,
    threads,
    drag: drag && { ...drag, isOver: t >= overAt(drag) },
  };
}

// `scene`'s state `t` ms in: every step at or before `t` applied, in
// order. `epoch` is the wall-clock time (ms) the scene starts at, which
// the entries' times count from.
export function sceneStateAt(
  scene: DemoScene,
  t: number,
  epoch = 0,
): SceneState {
  let built = initialState(scene);
  for (const step of scene.steps) {
    if (step.at > t) break;
    built = applyStep(built, step, scene.thread.id, epoch);
  }
  return view(built, t);
}

export interface PlayerState {
  sceneId: string;
  sceneIndex: number;
  // Ms into the scene, and how long it lasts.
  position: number;
  duration: number;
  playing: boolean;
  // The last scene finished (without `loop`).
  ended: boolean;
  speed: number;
  scene: SceneState;
}

export interface ScenarioPlayerOptions {
  scenario: DemoScenario;
  clock: DemoClock;
  onState: (state: PlayerState) => void;
  // After the last scene, start over from the first.
  loop?: boolean;
  // The wall-clock time (ms since the epoch) each scene starts at, for
  // the times its entries show. Defaults to `clock.now()` at creation.
  epoch?: number;
}

export interface ScenarioPlayer {
  play(): void;
  pause(): void;
  // Playback rate: 2 is twice as fast. Must be > 0.
  setSpeed(speed: number): void;
  // Jumps to a scene's start, playing on if it was playing.
  seekToScene(id: string): void;
  // Jumps to `ms` into the current scene (clamped to it), rebuilt from the
  // scene's start.
  seek(ms: number): void;
  getState(): PlayerState;
  // Stops for good: no more timers or `onState` calls.
  dispose(): void;
}

export function createScenarioPlayer(
  options: ScenarioPlayerOptions,
): ScenarioPlayer {
  const { scenario, clock, onState, loop = false } = options;
  const epoch = options.epoch ?? clock.now();
  const scenes = scenario.scenes;
  const durations = scenes.map(sceneDuration);
  // A scenario with no length can't loop: it would spin.
  const canLoop = loop && durations.some((d) => d > 0);

  let sceneIndex = 0;
  let built = initialState(scenes[0]);
  let applied = 0;
  let position = 0;
  let playing = false;
  let ended = false;
  let speed = 1;
  let disposed = false;
  // While playing: the clock's time at which `position` was `anchor`.
  let anchorClock = 0;
  let anchor = 0;
  let cancel: (() => void) | null = null;

  const scene = () => scenes[sceneIndex];

  function advanceTo(t: number) {
    const steps = scene().steps;
    while (applied < steps.length && steps[applied].at <= t) {
      built = applyStep(built, steps[applied], scene().thread.id, epoch);
      applied++;
    }
    position = t;
  }

  function rebuild(index: number, t: number) {
    sceneIndex = index;
    built = initialState(scene());
    applied = 0;
    advanceTo(Math.max(0, Math.min(t, durations[index])));
  }

  function state(): PlayerState {
    return {
      sceneId: scene().id,
      sceneIndex,
      position,
      duration: durations[sceneIndex],
      playing,
      ended,
      speed,
      scene: view(built, position),
    };
  }

  function emit() {
    if (!disposed) onState(state());
  }

  function unschedule() {
    cancel?.();
    cancel = null;
  }

  // When something next changes: a step, a typed character, a drag, the end.
  function nextChange(): number {
    let next = durations[sceneIndex];
    const step = scene().steps[applied];
    if (step) next = Math.min(next, step.at);
    for (const typing of Object.values(built.typing)) {
      const at = nextCharAt(typing, position);
      if (at !== null) next = Math.min(next, at);
    }
    if (built.drag) {
      const { at, ms } = built.drag;
      for (const change of [overAt(built.drag), at + ms]) {
        if (change > position) next = Math.min(next, change);
      }
    }
    return next;
  }

  function schedule() {
    unschedule();
    if (!playing || disposed) return;
    const target = nextChange();
    const delay = Math.max(0, (target - position) / speed);
    cancel = clock.schedule(() => tick(target), delay);
  }

  function tick(target: number) {
    cancel = null;
    if (!playing || disposed) return;
    const elapsed = (clock.now() - anchorClock) * speed;
    advanceTo(
      Math.min(durations[sceneIndex], Math.max(target, anchor + elapsed)),
    );
    if (position >= durations[sceneIndex]) {
      const last = sceneIndex === scenes.length - 1;
      if (last && !canLoop) {
        playing = false;
        ended = true;
        emit();
        return;
      }
      // The scene's end, then the next scene's start.
      emit();
      rebuild(last ? 0 : sceneIndex + 1, 0);
      anchorClock = clock.now();
      anchor = 0;
      // A scene with no length passes straight on.
      emit();
      if (durations[sceneIndex] === 0) {
        tick(0);
        return;
      }
      schedule();
      return;
    }
    emit();
    schedule();
  }

  function sync() {
    // Pins `position` to now before a change of rate or state.
    if (playing) {
      const elapsed = (clock.now() - anchorClock) * speed;
      advanceTo(Math.min(durations[sceneIndex], anchor + elapsed));
    }
    anchorClock = clock.now();
    anchor = position;
  }

  advanceTo(0);

  const player: ScenarioPlayer = {
    play() {
      if (disposed || playing) return;
      if (ended) {
        ended = false;
        rebuild(0, 0);
      }
      playing = true;
      anchorClock = clock.now();
      anchor = position;
      emit();
      if (position >= durations[sceneIndex]) tick(position);
      else schedule();
    },
    pause() {
      if (disposed || !playing) return;
      sync();
      playing = false;
      unschedule();
      emit();
    },
    setSpeed(next) {
      if (!(next > 0) || !Number.isFinite(next)) {
        throw new RangeError(`speed must be > 0, got ${next}`);
      }
      if (disposed) return;
      sync();
      speed = next;
      emit();
      schedule();
    },
    seekToScene(id) {
      const index = scenes.findIndex((s) => s.id === id);
      if (index < 0) throw new RangeError(`no scene "${id}"`);
      if (disposed) return;
      ended = false;
      rebuild(index, 0);
      anchorClock = clock.now();
      anchor = 0;
      emit();
      schedule();
    },
    seek(ms) {
      if (disposed) return;
      ended = false;
      rebuild(sceneIndex, ms);
      anchorClock = clock.now();
      anchor = position;
      emit();
      schedule();
    },
    getState: state,
    dispose() {
      disposed = true;
      playing = false;
      unschedule();
    },
  };
  emit();
  return player;
}
