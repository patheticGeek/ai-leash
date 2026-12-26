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
