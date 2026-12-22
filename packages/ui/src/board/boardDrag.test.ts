import { columnTasks } from "@ai-leash/core/board";
import { describe, expect, it } from "vitest";
import { type DropCell, dropBefore, nextDropTarget } from "./boardDrag";
import { BOARD } from "./boardFixture";

const cell = (lane: string, name: string, ...cardIds: string[]): DropCell => ({
  id: `${lane}/${name}`,
  lane,
  cardIds,
});

describe("nextDropTarget", () => {
  // a's column, an empty one, and a longer one; then a second lane.
  const cells = [
    cell("one", "x", "a", "b"),
    cell("one", "y"),
    cell("one", "z", "c", "d", "e"),
    cell("two", "x", "f"),
    cell("two", "y"),
    cell("two", "z", "g"),
  ];
  const from = (over: string, key: Parameters<typeof nextDropTarget>[3]) =>
    nextDropTarget(cells, "b", over, key);

  it("goes through the columns, empty ones included", () => {
    expect(from("b", "ArrowRight")).toBe("one/y");
    expect(from("one/y", "ArrowRight")).toBe("c");
    expect(from("d", "ArrowRight")).toBeNull();
    expect(from("a", "ArrowLeft")).toBeNull();
    // Past the end of its own column: its own last place.
    expect(nextDropTarget(cells, "c", "e", "ArrowLeft")).toBe("one/y");
    expect(from("one/y", "ArrowLeft")).toBe("a");
  });

  it("goes down a column to its end, then into the next lane", () => {
    expect(from("d", "ArrowDown")).toBe("e");
    expect(from("e", "ArrowDown")).toBe("one/z");
    expect(from("one/z", "ArrowDown")).toBe("g");
    // Its own column ends at its last card.
    expect(from("b", "ArrowDown")).toBe("f");
    expect(from("two/x", "ArrowDown")).toBeNull();
  });

  it("comes back up the same way", () => {
    expect(from("one/z", "ArrowUp")).toBe("e");
    expect(from("g", "ArrowUp")).toBe("one/z");
    expect(from("f", "ArrowUp")).toBe("b");
    expect(from("a", "ArrowUp")).toBeNull();
  });
});

describe("dropBefore", () => {
  const backlog = columnTasks(BOARD.tasks, "backlog"); // t1, t2, t3

  it("lands before a card of another column, or at the end", () => {
    expect(dropBefore(backlog, "t4", "t2")).toBe("t2");
    expect(dropBefore(backlog, "t4", null)).toBeNull();
    expect(dropBefore([], "t4", null)).toBeNull();
  });

  it("lands after the card when dragged down its own column", () => {
    expect(dropBefore(backlog, "t1", "t2")).toBe("t3");
    expect(dropBefore(backlog, "t1", "t3")).toBeNull();
    expect(dropBefore(backlog, "t3", "t1")).toBe("t1");
  });

  it("is undefined when the card is already there", () => {
    expect(dropBefore(backlog, "t3", null)).toBeUndefined();
    expect(dropBefore(backlog, "t1", "t1")).toBeUndefined();
  });
});
