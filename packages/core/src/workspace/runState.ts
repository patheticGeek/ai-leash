import type { Action, RunStatus } from "../types/index.ts";

// How an action's current or last run stands, shared by every surface that
// shows it (the Actions tab's rows, the top bar's split button and its
// dropdown) so they agree on colour and wording. Running is the attention
// state (warning, pulsing dot); a run that exited on its own with a non-zero
// code is the one failure worth flagging (error).
export type RunTone = "warning" | "error" | "neutral";

const LABELS: Record<RunStatus, string> = {
  running: "Running",
  exited: "Exited",
  stopped: "Stopped",
  unknown: "Ended",
};

/** The one the desktop's top bar shows: the one run last in this checkout,
 * or else the first. */
export function currentAction(actions: readonly Action[]): Action | null {
  return actions.find((a) => a.isLastRun) ?? actions[0] ?? null;
}

/** Those that run, the one to name first: the current one if it's among them,
 * or else the one started last. */
export function runningActions(actions: readonly Action[]): Action[] {
  const current = currentAction(actions);
  const startedAt = (a: Action) => a.run?.startedAt ?? 0;
  return actions
    .filter((a) => runState(a).isRunning)
    .sort((a, b) =>
      a === current ? -1 : b === current ? 1 : startedAt(b) - startedAt(a),
    );
}

export function runState({ run }: Action): {
  tone: RunTone;
  label: string;
  isRunning: boolean;
  hasFailed: boolean;
} {
  const isRunning = run?.status === "running";
  const hasFailed = run?.status === "exited" && !!run.exitCode;
  const label = run ? LABELS[run.status] : "Not started";
  return {
    tone: isRunning ? "warning" : hasFailed ? "error" : "neutral",
    label: hasFailed ? `${label} ${run.exitCode}` : label,
    isRunning,
    hasFailed,
  };
}
