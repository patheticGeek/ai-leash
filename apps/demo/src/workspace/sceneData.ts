// A scene's state as the views' data: what the desktop app has from its
// database and backend (which turn runs since when, the sub-agents, the
// board), read off the scenario.

import type {
  DemoScene,
  DemoStep,
  DemoThreadState,
  SceneState,
} from "@ai-leash/core/demo";
import type { Board, Task } from "@ai-leash/core/types";
import { runningSummary, type SubAgentJob } from "@ai-leash/core/workspace";
import type { ThreadActivity } from "@ai-leash/ui/nav";
import type { DirectorState } from "../playback/director";
import { EPOCH } from "../playback/scenes";
import { EPICS, PROJECT, threadById } from "./project";

// The sub-agents a thread has as a scene goes on: a new list at each step
// that changes them, so what's drawn from one only changes with it.
interface SubAgentStage {
  at: number;
  agents: SubAgentJob[];
}
const stagesByScene = new WeakMap<DemoScene, Map<string, SubAgentStage[]>>();
const NO_SUB_AGENTS: SubAgentJob[] = [];

// One is done once its result came back to the thread.
function subAgentStages(scene: DemoScene, threadId: string): SubAgentStage[] {
  const stages: SubAgentStage[] = [];
  let agents = NO_SUB_AGENTS;
  for (const step of scene.steps) {
    if (step.kind !== "event") continue;
    if ((step.thread ?? scene.thread.id) !== threadId) continue;
    const { event } = step;
    if (event.type === "sub_agent_start") {
      const { subThreadId, description, model } = event.payload;
      agents = [
        ...agents,
        {
          subThreadId,
          ownerThreadId: threadId,
          description,
          status: "running",
          startedAt: EPOCH + step.at,
          model,
        },
      ];
    } else if (
      event.type === "tool_call" &&
      event.payload.name === "sub_agent_result"
    ) {
      const { sub_thread_id: id } = event.payload.arguments as {
        sub_thread_id?: unknown;
      };
      agents = agents.map((a) =>
        a.subThreadId === id
          ? { ...a, status: "done", endedAt: EPOCH + step.at }
          : a,
      );
    } else {
      continue;
    }
    stages.push({ at: step.at, agents });
  }
  return stages;
}

// The sub-agents `threadId` has started, `position` ms into the scene.
export function subAgentsAt(
  scene: DemoScene,
  threadId: string,
  position: number,
): SubAgentJob[] {
  let byThread = stagesByScene.get(scene);
  if (!byThread) {
    byThread = new Map();
    stagesByScene.set(scene, byThread);
  }
  let stages = byThread.get(threadId);
  if (!stages) {
    stages = subAgentStages(scene, threadId);
    byThread.set(threadId, stages);
  }
  return stages.findLast((s) => s.at <= position)?.agents ?? NO_SUB_AGENTS;
}

// The steps a visitor can jump to by doing what the script does there.
export const answersPermission = (step: DemoStep) =>
  step.kind === "user" && step.action.type === "answer_permission";
export const answersQuestion = (step: DemoStep) =>
  step.kind === "user" && step.action.type === "answer_elicitation";
export const opensSideThread = (step: DemoStep) =>
  step.kind === "user" && step.action.type === "open_side_thread";
export const mentionsThread = (id: string) => (step: DemoStep) =>
  step.kind === "user" &&
  step.action.type === "mention_thread" &&
  step.action.mention === id;
export const picksChoice = (step: DemoStep) =>
  step.kind === "user" && step.action.type === "pick_choice";
export const picksModel =
  (threadId: string, model: string) => (step: DemoStep, scene: DemoScene) =>
    step.kind === "user" &&
    step.action.type === "pick_model" &&
    step.action.model === model &&
    (step.thread ?? scene.thread.id) === threadId;
export const startsTask = (id: string) => (step: DemoStep) =>
  step.kind === "user" &&
  step.action.type === "start_task" &&
  step.action.card === id;
export const savesComment = (step: DemoStep) =>
  step.kind === "user" && step.action.type === "save_comment";
export const sendsReview = (step: DemoStep) =>
  step.kind === "user" && step.action.type === "send_review";
export const armsAutoResume = (step: DemoStep) =>
  step.kind === "event" &&
  step.event.type === "rate_limit" &&
  step.event.payload?.armed === true;

// When the usage limit a scene runs into resets (ms since the epoch); null for
// a scene without one.
export function limitReset(scene: DemoScene): number | null {
  for (const step of scene.steps) {
    if (step.kind === "event" && step.event.type === "rate_limit") {
      return step.event.payload?.resetAt ?? null;
    }
  }
  return null;
}

// When the running turn started: the time of what opened it. Null when none
// runs.
export function turnStartedAt({
  running,
  state,
}: DemoThreadState): number | null {
  if (!running) return null;
  const opener = state.entries.findLast(
    (e) => e.kind === "turn_start" || (e.kind === "text" && e.role === "user"),
  );
  return opener && "time" in opener ? (opener.time ?? null) : null;
}

// What a thread's nav row shows it doing; nothing for one the scene isn't
// about.
export function activityOf(
  { scene, shown, position }: DirectorState,
  threadId: string,
): ThreadActivity | undefined {
  const thread = shown.threads[threadId];
  if (!thread) return undefined;
  const subAgents = subAgentsAt(scene, threadId, position).filter(
    (a) => a.status === "running",
  ).length;
  return {
    startedAtMs: turnStartedAt(thread),
    runningUnder: runningSummary({ subAgents, limited: 0, commands: 0 }),
    attention:
      shown.permission?.threadId === threadId
        ? "approval"
        : shown.elicitation?.threadId === threadId
          ? "question"
          : null,
  };
}

// The scene's cards as the board's tasks.
export function boardOf(shown: SceneState): Board {
  const tasks = shown.board.map(
    (card, index): Task => ({
      id: card.id,
      projectId: PROJECT,
      epicId: card.epic ?? null,
      number: card.number,
      title: card.title,
      description: "",
      status: card.status,
      priority: card.priority ?? "medium",
      size: card.size ?? null,
      position: (index + 1) * 1024,
      threadId: card.thread ?? null,
      startedByProject: true,
      createdAt: EPOCH / 1000,
      updatedAt: EPOCH / 1000,
      startedAt: null,
      completedAt: null,
      agent: {},
    }),
  );
  return {
    tasks,
    epics: EPICS,
    doneCount: tasks.filter((t) => t.status === "done").length,
    parallelMainCheckoutTasks: false,
  };
}

// A thread's name in the tab strip.
export function threadName(thread: DemoThreadState): string {
  const number = threadById(thread.meta.id)?.taskNumber;
  return number ? `Task ${number} · ${thread.meta.title}` : thread.meta.title;
}
