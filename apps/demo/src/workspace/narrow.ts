// On a phone the workspace is one pane at a time, the whole width: the centre
// (a thread or the board) or the side panel (the diff, a side thread, the
// board's project thread). The script says which, until the visitor picks.

import type { DemoScene, DemoStep } from "@ai-leash/core/demo";
import { useSyncExternalStore } from "react";
import { PROJECT_THREAD } from "./project";

export type PaneId = "centre" | "side";

// The three panes don't fit in less.
const NARROW = "(max-width: 899.98px)";

function onNarrowChange(onChange: () => void) {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export const useIsNarrow = () =>
  useSyncExternalStore(onNarrowChange, () => window.matchMedia(NARROW).matches);

// The board is shown this many ms before a card on it moves. It needs a step in
// that time: the position only moves on at one.
const BOARD_LEAD = 1500;

// The pane a step happens in; null for one that leaves things as they are.
function paneOfStep(scene: DemoScene, step: DemoStep): PaneId | null {
  if (step.kind !== "user") return null;
  switch (step.action.type) {
    case "type":
    case "send": {
      const thread = step.thread ?? scene.thread.id;
      // The board has the centre, with its project's thread beside it.
      return thread === PROJECT_THREAD || thread !== scene.thread.id
        ? "side"
        : "centre";
    }
    case "open_diff":
    case "write_comment":
    case "open_side_thread":
      return "side";
    case "save_comment": {
      // The last one: the review waits in the message box to be sent.
      const next = scene.steps.find((s) => s.at > step.at && s.kind === "user");
      const isLast =
        next?.kind === "user" && next.action.type === "send_review";
      return isLast ? "centre" : "side";
    }
    case "send_review":
    case "start_task":
    case "move_card":
    case "open_thread":
      return "centre";
    default:
      return null;
  }
}

const LED_UP_TO = new Set(["start_task", "move_card"]);
const leadOf = (step: DemoStep) =>
  step.kind === "user" && LED_UP_TO.has(step.action.type) ? BOARD_LEAD : 0;

// Where the scene is happening, `position` ms into it.
export function paneAt(scene: DemoScene, position: number): PaneId {
  let pane: PaneId = "centre";
  for (const step of scene.steps) {
    if (step.at - leadOf(step) > position) continue;
    pane = paneOfStep(scene, step) ?? pane;
  }
  return pane;
}
