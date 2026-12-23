import { type DemoScene, sceneDuration } from "@ai-leash/core/demo";
import { describe, expect, it, vi } from "vitest";
import { createDirector, type DirectorOptions } from "./director";
import { connectEmbed, readOptions } from "./embed";
import { createFakeClock } from "./fakeClock";

const scene = (id: string): DemoScene => ({
  id,
  title: id.toUpperCase(),
  thread: { id: `${id}-thread`, title: id },
  duration: 1000,
  steps: [
    { at: 100, kind: "event", event: { type: "chunk", payload: "One" } },
    { at: 500, kind: "event", event: { type: "chunk", payload: " two" } },
  ],
});
const SCENES = [scene("a"), scene("b"), scene("c")];

function setUp(options: Partial<DirectorOptions> = {}) {
  const { clock, advance, pending } = createFakeClock();
  const director = createDirector({
    scenes: SCENES,
    clock,
    epoch: 50_000,
    ...options,
  });
  director.setVisible(false);
  director.setVisible(true);
  const at = () => {
    const { scene, position } = director.getState();
    return `${scene.id}@${position}`;
  };
  return { director, advance, pending, at };
}

describe("createDirector", () => {
  it("tours the scenes and starts over", () => {
    const { director, advance, at } = setUp();
    expect(at()).toBe("a@0");
    advance(1000);
    expect(at()).toBe("b@0");
    advance(2000);
    expect(at()).toBe("a@0");
    expect(director.getState().run).toBe(4);
  });

  it("plays a pinned scene again; an unknown one starts the tour", () => {
    const pinned = setUp({ pinned: "b" });
    pinned.advance(1000);
    expect(pinned.at()).toBe("b@0");
    expect(setUp({ pinned: "nope" }).at()).toBe("a@0");
  });

  it("stays at a scene's end once the visitor took over", () => {
    const { director, advance, at } = setUp();
    director.hold();
    advance(3000);
    expect(at()).toBe("a@1000");
    expect(director.getState().isPlaying).toBe(false);
    // Time goes on there.
    expect(director.now()).toBe(53_000);

    director.setPlaying(true);
    expect(at()).toBe("b@0");
    expect(director.getState().isHeld).toBe(false);
    advance(1000);
    expect(at()).toBe("c@0");
  });

  it("pauses, by hand or off screen", () => {
    const { director, advance, pending, at } = setUp();
    advance(200);
    director.setPlaying(false);
    advance(5000);
    expect(pending()).toBe(0);
    expect(director.now()).toBe(50_200);
    director.setPlaying(true);
    director.setVisible(false);
    advance(5000);
    expect(director.getState().isPlaying).toBe(true);
    expect(at()).toBe("a@200");
    director.setVisible(true);
    advance(300);
    expect(at()).toBe("a@500");
  });

  it("jumps ahead to a step, never back", () => {
    const { director, advance, at } = setUp();
    expect(director.skipTo((s) => s.at === 500)).toBe(true);
    expect(at()).toBe("a@500");
    expect(director.skipTo((s) => s.at === 100)).toBe(false);
    advance(500);
    expect(at()).toBe("b@0");
  });

  it("shows ends and plays nothing with less motion", () => {
    const { director, advance, pending, at } = setUp({ isStill: true });
    expect(at()).toBe(`a@${sceneDuration(SCENES[0])}`);
    advance(5000);
    expect(pending()).toBe(0);
    expect(director.now()).toBe(51_000);
    director.showScene("c");
    expect(at()).toBe("c@1000");
    expect(director.getState().isPlaying).toBe(false);
    director.setStill(false);
    expect(at()).toBe("c@0");
  });
});

describe("the embed", () => {
  it("reads the page's options", () => {
    expect(readOptions("?scene=board&embed=1")).toEqual({
      scene: "board",
      isEmbed: true,
    });
    expect(readOptions("")).toEqual({ scene: null, isEmbed: false });
  });

  it("tells the parent which scene is on, and takes one from it", () => {
    const { director, advance } = setUp();
    const parent = { postMessage: vi.fn() };
    const self = Object.assign(new EventTarget(), { parent });
    const disconnect = connectEmbed(director, self as unknown as Window);
    const sent = () =>
      parent.postMessage.mock.calls.map(([message]) => message.scene);
    const receive = (data: unknown, source: unknown = parent) =>
      self.dispatchEvent(Object.assign(new Event("message"), { data, source }));
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        type: "ai-leash-demo:state",
        scene: "a",
        scenes: SCENES.map(({ id, title }) => ({ id, title })),
        isPlaying: true,
        isStill: false,
      },
      "*",
    );

    // Not for each step, only when the scene changes.
    advance(600);
    expect(sent()).toEqual(["a"]);
    receive({ type: "ai-leash-demo:scene", id: "c" });
    expect(director.getState().scene.id).toBe("c");
    expect(sent().at(-1)).toBe("c");

    // Unknown scenes, other messages and other windows change nothing.
    receive({ type: "ai-leash-demo:scene", id: "nope" });
    receive({ type: "ai-leash-demo:scene", id: "a" }, {});
    receive({ type: "other", id: "a" });
    receive("ai-leash-demo:scene");
    expect(director.getState().scene.id).toBe("c");

    disconnect();
    receive({ type: "ai-leash-demo:scene", id: "a" });
    expect(director.getState().scene.id).toBe("c");
  });

  it("plays for a visitor with less motion once the parent asks", () => {
    const { director, advance } = setUp({ isStill: true });
    const parent = { postMessage: vi.fn() };
    const self = Object.assign(new EventTarget(), { parent });
    connectEmbed(director, self as unknown as Window);
    advance(600);
    expect(director.getState()).toMatchObject({
      isStill: true,
      isPlaying: false,
    });

    self.dispatchEvent(
      Object.assign(new Event("message"), {
        data: { type: "ai-leash-demo:play" },
        source: parent,
      }),
    );
    expect(director.getState()).toMatchObject({
      isStill: false,
      isPlaying: true,
      position: 0,
    });
    expect(parent.postMessage.mock.lastCall?.[0]).toMatchObject({
      isStill: false,
    });
    advance(600);
    expect(director.getState().position).toBeGreaterThan(0);
  });

  it("does nothing in a page of its own", () => {
    const { director } = setUp();
    const self = new EventTarget() as unknown as { parent: unknown };
    self.parent = self;
    expect(() => connectEmbed(director, self as Window)()).not.toThrow();
  });
});
