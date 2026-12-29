import { expect, it } from "vitest";
import { BOARD, EPICS } from "./boardFixture";
import { tidyGroups } from "./tidyUp";

const NOW = 100 * 86_400;
const at = (id: string, days: number) => {
  const task = BOARD.tasks.find((t) => t.id === id);
  if (!task) throw new Error(`no task ${id}`);
  return { ...task, updatedAt: NOW - days * 86_400 };
};

it("lists what waits by epic, longest untouched first", () => {
  // t1 has no epic, t2 and t4 have e1, t3 has e2, and t5 is in progress.
  const tasks = [
    at("t1", 4),
    at("t2", 2),
    at("t3", 0),
    at("t4", 9),
    at("t5", 50),
  ];
  const groups = tidyGroups(tasks, EPICS, NOW * 1000);
  expect(
    groups.map((g) => [
      g.epic?.id ?? g.key,
      ...g.tasks.map(({ task, days }) => `${task.id} ${days}`),
    ]),
  ).toEqual([
    ["e1", "t4 9", "t2 2"],
    ["none", "t1 4"],
  ]);
});
