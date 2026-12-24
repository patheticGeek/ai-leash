// The scenes, in the order they play: one scenario file each, checked as it
// loads (`parseScenario` says where a file is wrong).

import { type DemoScene, parseScenario } from "@ai-leash/core/demo";
import agent from "../../scenarios/agent.json";
import autoResume from "../../scenarios/auto-resume.json";
import board from "../../scenarios/board.json";
import connectedThreads from "../../scenarios/connected-threads.json";
import distractionKiller from "../../scenarios/distraction-killer.json";
import mockups from "../../scenarios/mockups.json";
import palette from "../../scenarios/palette.json";
import review from "../../scenarios/review.json";
import sideThread from "../../scenarios/side-thread.json";
import switchAgents from "../../scenarios/switch-agents.json";

// The wall-clock time every scene starts at: made up and fixed, so times
// read the same on every visit. A `rate_limit` step's `resetAt` is an
// absolute time, so the ones in `auto-resume.json` count from this.
export const EPOCH = Date.UTC(2026, 0, 15, 10, 16);

export const SCENES: readonly DemoScene[] = [
  agent,
  review,
  board,
  connectedThreads,
  switchAgents,
  mockups,
  sideThread,
  autoResume,
  distractionKiller,
  palette,
].flatMap((file) => parseScenario(file).scenes);
