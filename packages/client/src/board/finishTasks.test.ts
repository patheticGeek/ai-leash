import type {
  BoardTask,
  FinishConfirmation,
  SetDoneParams,
  SetDoneResult,
} from "@ai-leash/core/types";
import { expect, it } from "vitest";
import { createFakeHost } from "../testing";
import {
  agreedTo,
  answerWorktree,
  askListToCleanUp,
  finishList,
  finishTasks,
  goOnWith,
  leftBehind,
  pickedToFinish,
  type TaskToFinish,
  tasksOfThread,
  tasksToFinish,
  unfinishedWork,
} from "./index";

const task = (
  id: string,
  status: TaskToFinish["status"],
  more: Partial<TaskToFinish> = {},
): TaskToFinish => ({ id, number: 1, title: id, status, ...more });
const agreedOf = (p: SetDoneParams) => [
  p.confirmedCleanup,
  p.confirmedLoss,
  p.pickedWorktree,
];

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
  ]);
  expect(host.askedFor("board.check_finish")).toEqual([
    { taskIds: ["a", "b", "c"] },
  ]);
  expect(pickedToFinish(tasks)).toEqual(["a"]);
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
  const { left } = await finishTasks(host, tasks, ["a", "b"]);
  expect(host.askedFor("board.finish_tasks")).toEqual([
    { taskIds: ["a", "b"], confirmedTaskIds: ["b"], pickedWorktree: "ask" },
  ]);
  expect(left).toEqual([{ ...tasks[0], loss: loss("a") }]);
  expect(await finishTasks(host, tasks, [])).toEqual({ left: [] });
});

it("offers a thread's open tasks", async () => {
  const host = createFakeHost({
    "board.task": ({ taskId }) => ({
      task: task(taskId, taskId === "old" ? "done" : "review") as BoardTask,
    }),
  });
  const offered = async (...ids: string[]) => {
    const linkedTasks = ids.map((id) => ({ id, number: 1, title: id }));
    const tasks = await tasksOfThread(host, { linkedTasks });
    return tasks.map(({ id }) => id);
  };
  expect(await offered()).toEqual([]);
  expect(await offered("old")).toEqual([]);
  expect(await offered("a", "old", "b")).toEqual(["a", "b"]);
});

it("marks a list's thread done first, and asks again when it's refused", async () => {
  let isRefused = true;
  const host = createFakeHost({
    "threads.set_done": () =>
      isRefused
        ? { outcome: "needs_confirmation", confirmation: loss("a") }
        : { outcome: "changed" },
    "board.finish_tasks": () => ({ confirmations: [loss("b")] }),
  });
  const list = {
    threadId: "t",
    tasks: [task("a", "review"), task("b", "review")],
  };
  const again = await finishList(host, list, ["a", "b"]);
  expect(host.askedFor("board.finish_tasks")).toEqual([]);
  expect(again).toEqual({ ...list, threadLoss: loss("a") });
  isRefused = false;
  expect(await finishList(host, again, ["a", "b"])).toEqual({
    tasks: [{ ...list.tasks[1], loss: loss("b") }],
  });
  expect(host.askedFor("threads.set_done").at(-1)).toEqual({
    threadId: "t",
    isDone: true,
    isOnlyThread: true,
    confirmedTaskId: "a",
    confirmedCleanup: false,
    confirmedLoss: true,
    pickedWorktree: "ask",
  });
  expect(host.askedFor("board.finish_tasks")).toEqual([
    { taskIds: ["a", "b"], confirmedTaskIds: [], pickedWorktree: "ask" },
  ]);
});

it("agrees to leave what a thread without a task has to clean up", () => {
  expect(agreedTo()).toEqual({
    confirmedCleanup: false,
    confirmedLoss: false,
    pickedWorktree: "ask",
  });
  const asked = { outcome: "needs_cleanup" as const };
  const work = unfinishedWork(asked, "t");
  expect(work).toMatchObject({ threadsToCleanUp: ["t"] });
  expect(agreedTo(work)).toEqual({
    confirmedCleanup: true,
    confirmedLoss: false,
    pickedWorktree: "ask",
  });
  expect(unfinishedWork({ outcome: "changed" }, "t")).toBeNull();
});

it("agrees to lose what's in the worktree of a thread without a task", () => {
  const lost = { uncommitted: ["?? a"], unmergedCommits: [] };
  const asked = { outcome: "loses_work" as const, ...lost };
  const work = unfinishedWork({ ...asked, needsCleanup: false }, "t");
  expect(work).toEqual(lost);
  expect(agreedTo(work)).toEqual({
    confirmedCleanup: false,
    confirmedLoss: true,
    pickedWorktree: "ask",
  });
  const both = unfinishedWork({ ...asked, needsCleanup: true }, "t");
  expect(both).toEqual({ ...lost, threadsToCleanUp: ["t"] });
});

it("asks about the worktree first, and remembers what was said", async () => {
  const asks = {
    outcome: "asks_worktree" as const,
    worktrees: [{ path: "/wt/cart" }],
  };
  const lost = { uncommitted: ["?? a"], unmergedCommits: [] };
  const answers: SetDoneResult[] = [
    asks,
    { outcome: "loses_work", ...lost, needsCleanup: false },
    { outcome: "changed" },
  ];
  const host = createFakeHost({
    "threads.set_done": () => answers.shift() ?? { outcome: "changed" },
    "preferences.update": () => ({}),
  });
  const left = { id: "t", needsCleanup: true };
  const list = { threadId: "t", tasks: [], threadLoss: leftBehind(left) };

  const first = await finishList(host, list, []);
  const asked = first.asked;
  expect(asked?.askedWorktrees).toEqual([{ path: "/wt/cart" }]);
  if (!asked) return;
  const answer = await answerWorktree(host, asked, true, true);
  expect(answer.askedWorktrees).toBeUndefined();
  expect(host.askedFor("preferences.update")).toEqual([
    { pickedWorktrees: "remove" },
  ]);
  const second = await finishList(host, goOnWith(first, answer), []);
  expect(second.threadLoss).toMatchObject(lost);
  expect(await finishList(host, second, [])).toEqual({ tasks: [] });
  const said = host.askedFor("threads.set_done").map((p) => agreedOf(p));
  expect(said).toEqual([
    [true, false, "ask"],
    [true, false, "remove"],
    [true, true, "remove"],
  ]);

  // Once only: nothing is set.
  await answerWorktree(host, asked, false, false);
  expect(host.askedFor("preferences.update")).toHaveLength(1);
});

it("asks once about the worktrees of all the tasks", async () => {
  const worktrees = [{ path: "/wt/a" }, { path: "/wt/b" }];
  const host = createFakeHost({
    "board.finish_tasks": ({ pickedWorktree }) => ({
      confirmations: [],
      worktrees: pickedWorktree === "ask" ? worktrees : undefined,
    }),
  });
  const list = { tasks: [task("a", "review"), task("b", "review")] };
  const first = await finishList(host, list, ["a"]);
  expect(first).toMatchObject({
    ...list,
    asked: { askedWorktrees: worktrees },
  });
  if (!first.asked) return;
  const answer = await answerWorktree(host, first.asked, false, false);
  const left = await finishList(host, goOnWith(first, answer), ["a"]);
  expect(left.tasks).toEqual([]);
  const said = host.askedFor("board.finish_tasks").map((p) => p.pickedWorktree);
  expect(said).toEqual(["ask", "keep"]);
});

it("asks about a list's thread again when it left something by now", async () => {
  const host = createFakeHost({
    "threads.set_done": ({ confirmedCleanup }) =>
      confirmedCleanup ? { outcome: "changed" } : { outcome: "needs_cleanup" },
    "board.finish_tasks": () => ({ confirmations: [] }),
  });
  const list = {
    threadId: "t",
    tasks: [task("a", "review")],
  };
  const again = await finishList(host, list, ["a"]);
  expect(again).toEqual({
    ...list,
    threadLoss: leftBehind({ id: "t", needsCleanup: true }),
  });
  expect(host.askedFor("board.finish_tasks")).toEqual([]);
  expect(await finishList(host, again, ["a"])).toEqual({ tasks: [] });
});

it("has agents clean up, and leaves what they work on as it is", async () => {
  const host = createFakeHost({ "threads.send": () => ({}) });
  const left = (id: string) => ({
    ...loss(id),
    threadsToCleanUp: [`thread-${id}`, "both"],
  });
  const tasks = [
    task("a", "review", { loss: left("a") }),
    task("b", "review", { loss: loss("b") }),
  ];
  const list = await askListToCleanUp(host, { tasks }, () => "new");
  expect(list?.tasks.map((t) => t.id)).toEqual(["b"]);
  const [sent, second, ...others] = host.askedFor("threads.send");
  expect(sent).toMatchObject({ threadId: "thread-a", clientId: "new" });
  expect(second).toMatchObject({ threadId: "both" });
  expect(others).toEqual([]);
  expect(sent.text).toContain("`set_needs_cleanup`");
  // Nothing is left once the thread itself was asked.
  const own = task("a", "review", { loss: left("a") });
  const ofThread = { threadId: "thread-a", tasks: [own] };
  expect(await askListToCleanUp(host, ofThread, () => "new")).toBeNull();
  expect(host.askedFor("threads.send")).toHaveLength(4);
});
