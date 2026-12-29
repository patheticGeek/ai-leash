import type { BoardTask, FinishConfirmation } from "@ai-leash/core/types";
import { expect, it } from "vitest";
import { createFakeHost } from "../testing";
import {
  finishList,
  finishTasks,
  pickedToFinish,
  type TaskToFinish,
  tasksOfThread,
  tasksToFinish,
} from "./index";

const task = (
  id: string,
  status: TaskToFinish["status"],
  more: Partial<TaskToFinish> = {},
): TaskToFinish => ({ id, number: 1, title: id, status, ...more });
const loss = (taskId: string): FinishConfirmation => ({
  taskId,
  taskNumber: 1,
  taskTitle: taskId,
  uncommitted: [" M a.ts"],
  unmergedCommits: [],
});

it("picks what's under way, but nothing that would lose work", async () => {
  const host = createFakeHost({
    "board.check_finish": () => ({ confirmations: [loss("b")] }),
  });
  const tasks = await tasksToFinish(host, [
    task("a", "review"),
    task("b", "review"),
    task("c", "todo"),
    task("d", "done"),
    task("e", "todo", { isLocked: true }),
  ]);
  expect(host.askedFor("board.check_finish")).toEqual([
    { taskIds: ["a", "b", "c", "e"] },
  ]);
  expect(pickedToFinish(tasks)).toEqual(["a", "e"]);
});

it("confirms only the losses that were shown, and tells of new ones", async () => {
  const host = createFakeHost({
    "board.finish_tasks": () => ({ confirmations: [loss("a")] }),
  });
  const tasks = [
    task("a", "review"),
    task("b", "review", { loss: loss("b") }),
    task("c", "review", { loss: loss("c") }),
  ];
  const left = await finishTasks(host, tasks, ["a", "b"]);
  expect(host.askedFor("board.finish_tasks")).toEqual([
    { taskIds: ["a", "b"], confirmedTaskIds: ["b"] },
  ]);
  expect(left).toEqual([{ ...tasks[0], loss: loss("a") }]);
  expect(await finishTasks(host, tasks, [])).toEqual([]);
});

it("offers a thread's open tasks, unless that's only its own", async () => {
  const host = createFakeHost({
    "board.task": ({ taskId }) => ({
      task: task(taskId, taskId === "old" ? "done" : "review") as BoardTask,
    }),
    "board.check_finish": () => ({ confirmations: [] }),
  });
  const linked = (...ids: string[]) =>
    ids.map((id) => ({ id, number: 1, title: id }));
  const offered = async (...ids: string[]) =>
    (
      await tasksOfThread(host, { taskId: "own", linkedTasks: linked(...ids) })
    ).map(({ id, isLocked }) => [id, isLocked]);
  expect(await offered("own")).toEqual([]);
  expect(host.askedFor("board.task")).toEqual([]);
  expect(await offered("own", "old")).toEqual([]);
  expect(await offered("own", "old", "other")).toEqual([
    ["own", true],
    ["other", false],
  ]);
});

it("marks a list's thread done first, and asks again when it's refused", async () => {
  let isRefused = true;
  const host = createFakeHost({
    "threads.set_done": () =>
      isRefused
        ? { outcome: "needs_confirmation", confirmation: loss("own") }
        : { outcome: "changed" },
    "board.finish_tasks": () => ({ confirmations: [loss("b")] }),
  });
  const list = {
    threadId: "t",
    tasks: [
      task("own", "review", { isLocked: true }),
      task("a", "review"),
      task("b", "review"),
    ],
  };
  const again = await finishList(host, list, ["own", "a", "b"]);
  expect(host.askedFor("board.finish_tasks")).toEqual([]);
  expect(again.threadId).toBe("t");
  expect(again.tasks[0].loss).toEqual(loss("own"));
  isRefused = false;
  expect(await finishList(host, again, ["own", "a", "b"])).toEqual({
    tasks: [{ ...list.tasks[2], loss: loss("b") }],
  });
  expect(host.askedFor("threads.set_done").at(-1)).toEqual({
    threadId: "t",
    isDone: true,
    confirmedTaskId: "own",
  });
  expect(host.askedFor("board.finish_tasks")).toEqual([
    { taskIds: ["a", "b"], confirmedTaskIds: [] },
  ]);
});
