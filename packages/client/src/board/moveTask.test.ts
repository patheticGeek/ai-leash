import type { Board, BoardTask } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it } from "vitest";
import { createFakeHost, type FakeHost } from "../testing";
import { BOARD, createTopicStore, type TopicStore } from "../topics";
import { type HeldBoard, moveTask } from "./index";

const task = (id: string): BoardTask => ({
  id,
  number: 1,
  title: id,
  status: "todo",
  priority: "medium",
  createdAt: 1,
  updatedAt: 1,
});
const board = (...tasks: BoardTask[]): Board => ({
  tasks,
  epics: [],
  doneCount: 0,
});

const of = { projectId: "p" };
let host: FakeHost;
let topics: TopicStore;
let held: HeldBoard[];

const shown = () => topics.read(BOARD, of).value;
const cards = () => shown()?.tasks.map((t) => [t.id, t.status]);
const toReview = { status: "review", beforeId: null, epicId: "e" } as const;

beforeEach(() => {
  host = createFakeHost({ "board.update_task": () => ({}) });
  topics = createTopicStore(host);
  topics.hold(BOARD, of);
  host.followers("board", of).start(board(task("a"), task("b")));
  held = [
    {
      read: () => topics.read(BOARD, of).value,
      write: (next) => topics.update(BOARD, of, () => next),
    },
  ];
});

describe("a card that's moved", () => {
  it("is in its place at once, and it's one change", async () => {
    const done = moveTask(host, held, "a", toReview);
    expect(cards()).toEqual([
      ["b", "todo"],
      ["a", "review"],
    ]);
    expect(shown()?.tasks[1]?.epicId).toBe("e");
    await done;
    expect(host.askedFor("board.update_task")).toEqual([
      { taskId: "a", status: "review", beforeTaskId: null, epicId: "e" },
    ]);
  });

  it("goes back if the host refuses", async () => {
    host.answers["board.update_task"] = () => {
      throw { code: "failed", message: "no" };
    };
    await expect(moveTask(host, held, "a", toReview)).rejects.toThrow("no");
    expect(cards()).toEqual([
      ["a", "todo"],
      ["b", "todo"],
    ]);
  });

  it("stays as the host told of it since", async () => {
    host.answers["board.update_task"] = () => {
      host
        .followers("board", of)
        .tell({ type: "changed", board: board(task("b")) });
      throw { code: "failed", message: "gone" };
    };
    await expect(moveTask(host, held, "a", toReview)).rejects.toThrow("gone");
    expect(cards()).toEqual([["b", "todo"]]);
  });
});
