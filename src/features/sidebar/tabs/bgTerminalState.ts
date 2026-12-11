import type { BgTerminalSummary } from "../../../lib/tauriApi";

// How a background terminal stands, for its row's dot and its tab's icon.
// It's agent work, so it uses the agent status colours (design guide):
// blue (accent) while running, green after a clean exit, red after a failed
// one, neutral once stopped.
export function bgTerminalState(t: BgTerminalSummary): {
  tone: "accent" | "success" | "error" | "neutral";
  label: string;
} {
  if (t.status === "running") return { tone: "accent", label: "Running" };
  if (t.status === "stopped") return { tone: "neutral", label: "Stopped" };
  if (t.exitCode !== null && t.exitCode !== 0) {
    return { tone: "error", label: `Exited ${t.exitCode}` };
  }
  return { tone: "success", label: "Exited" };
}
