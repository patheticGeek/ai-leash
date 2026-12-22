// Plays a `DemoScenario`: applies each scene's steps at their time, the
// events through the same `applyThreadEvent` the desktop app uses, and
// hands every new state to `onState` for the demo's views to show.
//
// Pure: no timers of its own. The caller passes a `DemoClock` (the
// browser's `performance.now` and `setTimeout`, or a fake one in tests).
// A scene's state at a time is a function of the scene and that time
// (`sceneStateAt`), so seeking is deterministic: the player rebuilds from
// the scene's start.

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
import type { ElicitationRequestPayload } from "../types/threads.ts";
import {
  DEFAULT_CPS,
  type DemoCard,
  type DemoScenario,
  type DemoScene,
  type DemoStep,
  type DemoThreadMeta,
  sceneDuration,
  type UserAction,
} from "./scenario.ts";

export interface DemoClock {
  // Milliseconds, from any fixed origin.
  now(): number;
  // Calls `fn` after `ms`; the returned function cancels it.
  schedule(fn: () => void, ms: number): () => void;
}

export interface DemoThreadState {
  meta: DemoThreadMeta;
  state: ThreadState;
  // What the composer shows: typed so far, not sent yet.
  composer: string;
  // A turn is running: from a send (or a message the backend sent) until
  // its `done` or `error`.
  running: boolean;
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
  // The text selected in a thread's transcript.
  selection: { thread: string; text: string } | null;
  // The command palette, while open, with what's typed in it.
  palette: { query: string } | null;
}

interface Typing {
  base: string;
  text: string;
  cps: number;
  at: number;
}

// A scene's state as built step by step, with any typing still under way.
interface Built {
  scene: SceneState;
  typing: Record<string, Typing>;
}

function initialState(scene: DemoScene): Built {
  const threads: Record<string, DemoThreadState> = {};
  for (const meta of [scene.thread, ...(scene.sideThreads ?? [])]) {
    threads[meta.id] = {
      meta,
      state: EMPTY_THREAD_STATE,
      composer: "",
      running: false,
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
      selection: null,
      palette: null,
    },
    typing: {},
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

// Finishes `id`'s typing, if any: a step after it acts on all of it.
function finishTyping(built: Built, id: string): Built {
  const typing = built.typing[id];
  if (!typing) return built;
  const { [id]: _, ...rest } = built.typing;
  return withThread({ ...built, typing: rest }, id, (thread) => ({
    ...thread,
    composer: typing.base + typing.text,
  }));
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
      const finished = finishTyping(built, id);
      return {
        ...finished,
        typing: {
          ...finished.typing,
          [id]: {
            base: finished.scene.threads[id].composer,
            text: action.text,
            cps: action.cps ?? DEFAULT_CPS,
            at: step.at,
          },
        },
      };
    }
    case "send":
      return withThread(finishTyping(built, id), id, (thread) => ({
        ...thread,
        composer: "",
        running: true,
        state: {
          ...thread.state,
          entries: [
            ...thread.state.entries,
            userEntry(thread.composer, now, action.attachments),
          ],
        },
      }));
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
    case "select_text":
      return {
        ...built,
        scene: {
          ...built.scene,
          selection:
            action.text === null ? null : { thread: id, text: action.text },
        },
      };
    case "open_palette":
      return {
        ...built,
        scene: { ...built.scene, palette: { query: action.query ?? "" } },
      };
    case "close_palette":
      return { ...built, scene: { ...built.scene, palette: null } };
  }
}

// What's shown at `t`: typing still under way shows as far as it's got.
function view(built: Built, t: number): SceneState {
  const ids = Object.keys(built.typing);
  if (ids.length === 0) return built.scene;
  const threads = { ...built.scene.threads };
  for (const id of ids) {
    const typing = built.typing[id];
    threads[id] = {
      ...threads[id],
      composer: typing.base + typing.text.slice(0, typedChars(typing, t)),
    };
  }
  return { ...built.scene, threads };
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

  // When something next changes: a step, a typed character, the end.
  function nextChange(): number {
    let next = durations[sceneIndex];
    const step = scene().steps[applied];
    if (step) next = Math.min(next, step.at);
    for (const typing of Object.values(built.typing)) {
      const at = nextCharAt(typing, position);
      if (at !== null) next = Math.min(next, at);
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
