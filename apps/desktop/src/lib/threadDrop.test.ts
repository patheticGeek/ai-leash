import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  dragPointer,
  endThreadDrag,
  moveThreadDrag,
  registerThreadDropTarget,
  requestThreadMention,
  startThreadDrag,
  type ThreadDropState,
} from "./threadDrop";

// Tests run without a DOM: a composer's dock is just its box.
function box(left: number, top: number, width: number, height: number) {
  return {
    isConnected: true,
    contains: () => false,
    getBoundingClientRect: () =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
      }) as DOMRect,
  } as unknown as HTMLElement;
}

function composer(threadId: string | null, el: HTMLElement) {
  const states: ThreadDropState[] = [];
  const last = () => states[states.length - 1];
  const insert = vi.fn();
  const remove = registerThreadDropTarget({
    element: () => el,
    threadId,
    insert,
    setState: (s) => states.push(s),
  });
  return { last, insert, remove };
}

const removers: (() => void)[] = [];
beforeAll(() => {
  vi.stubGlobal("document", {
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("window", {
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});
afterEach(() => {
  endThreadDrag();
  for (const r of removers.splice(0)) r();
});

describe("thread drops", () => {
  it("mentions the dragged thread in the composer it's dropped on", () => {
    const main = composer("main", box(0, 0, 100, 50));
    const side = composer("side", box(200, 0, 100, 50));
    removers.push(main.remove, side.remove);
    startThreadDrag("other");
    expect(moveThreadDrag(250, 20)).not.toBeNull();
    expect(side.last()).toBe("mention");
    expect(endThreadDrag(250, 20)).toBe(true);
    expect(side.insert).toHaveBeenCalledWith("other");
    expect(main.insert).not.toHaveBeenCalled();
    expect(side.last()).toBeNull();
  });

  it("does nothing on the thread's own composer, but still takes the drop", () => {
    const main = composer("main", box(0, 0, 100, 50));
    removers.push(main.remove);
    startThreadDrag("main");
    moveThreadDrag(10, 10);
    expect(main.last()).toBe("self");
    expect(endThreadDrag(10, 10)).toBe(true);
    expect(main.insert).not.toHaveBeenCalled();
  });

  it("leaves a drop elsewhere, or a hidden composer, to the drag", () => {
    const hidden = composer("main", box(0, 0, 0, 0));
    removers.push(hidden.remove);
    startThreadDrag("other");
    expect(moveThreadDrag(0, 0)).toBeNull();
    expect(endThreadDrag(500, 500)).toBe(false);
    expect(hidden.insert).not.toHaveBeenCalled();
  });

  it("sends 'Mention in thread' to the latest composer that isn't its own", () => {
    const main = composer("main", box(0, 0, 100, 50));
    const side = composer("side", box(200, 0, 100, 50));
    removers.push(main.remove, side.remove);
    expect(requestThreadMention("side")).toBe(true);
    expect(main.insert).toHaveBeenCalledWith("side");
    expect(requestThreadMention("main")).toBe(true);
    expect(side.insert).toHaveBeenCalledWith("main");
    side.remove();
    expect(requestThreadMention("main")).toBe(false);
  });

  it("finds a dnd-kit drag's pointer from where it started and its delta", () => {
    vi.stubGlobal(
      "PointerEvent",
      class {
        clientX = 10;
        clientY = 20;
      },
    );
    const activatorEvent = new PointerEvent("pointerdown");
    expect(dragPointer({ activatorEvent, delta: { x: 5, y: -5 } })).toEqual({
      x: 15,
      y: 15,
    });
    expect(dragPointer({ activatorEvent: null, delta: { x: 0, y: 0 } })).toBe(
      null,
    );
  });
});
