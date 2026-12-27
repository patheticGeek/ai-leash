import { expect, it } from "vitest";
import type { Action, RunStatus } from "../types/index.ts";
import { currentAction, runningActions } from "./runState.ts";

const action = (
  id: string,
  status?: RunStatus,
  startedAt = 0,
  isLastRun?: boolean,
): Action => ({
  id,
  name: id,
  command: id,
  run: status && { terminalId: id, status, startedAt },
  isLastRun,
});

const ids = (actions: Action[]) => actions.map((a) => a.id);

it("has the one run last as the current one, or else the first", () => {
  const last = action("b", "stopped", 1, true);
  expect(currentAction([action("a"), last])).toBe(last);
  expect(currentAction([action("a"), action("b")])?.id).toBe("a");
  expect(currentAction([])).toBeNull();
});

it("names the current one first of those that run", () => {
  const actions = [
    action("a", "running", 3),
    action("b", "running", 1, true),
    action("c", "running", 2),
    action("d", "exited", 4),
  ];
  expect(ids(runningActions(actions))).toEqual(["b", "a", "c"]);
});

it("names the one started last where the current one doesn't run", () => {
  const actions = [
    action("a", "stopped", 9, true),
    action("b", "running", 1),
    action("c", "running", 2),
  ];
  expect(ids(runningActions(actions))).toEqual(["c", "b"]);
});
