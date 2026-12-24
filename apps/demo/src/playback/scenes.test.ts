import {
  createScenarioPlayer,
  type PlayerState,
  sceneDuration,
  sceneStateAt,
} from "@ai-leash/core/demo";
import { diffRows, rowsOfComment } from "@ai-leash/core/workspace";
import { describe, expect, it } from "vitest";
import { diffOf } from "../workspace/diff";
import {
  checkoutOf,
  EPICS,
  PROJECT_THREAD,
  threadById,
} from "../workspace/project";
import { createFakeClock } from "./fakeClock";
import { EPOCH, SCENES } from "./scenes";

it("plays the site's ten scenes in its order", () => {
  expect(SCENES.map((s) => s.title)).toEqual([
    "Agent thread",
    "Code review",
    "Project board",
    "Connected threads",
    "Switch agents",
    "Mockups",
    "Side thread",
    "Auto resume",
    "Distraction killer",
    "Commands",
  ]);
  expect(new Set(SCENES.map((s) => s.id)).size).toBe(SCENES.length);
});

describe.each(SCENES.map((s) => [s.id, s] as const))("%s", (_, scene) => {
  const end = sceneStateAt(scene, sceneDuration(scene), EPOCH);

  it("plays to its end", () => {
    const { clock, advance, pending } = createFakeClock();
    let last: PlayerState | undefined;
    const player = createScenarioPlayer({
      scenario: { version: 1, title: scene.title, scenes: [scene] },
      clock,
      epoch: EPOCH,
      onState: (state) => {
        last = state;
      },
    });
    player.play();
    advance(sceneDuration(scene));
    expect(last?.ended).toBe(true);
    expect(last?.scene).toEqual(end);
    expect(pending()).toBe(0);
    // Long enough to follow, short enough to wait for.
    expect(sceneDuration(scene)).toBeLessThanOrEqual(45_000);
  });

  it("leaves nothing half done", () => {
    expect(end.permission).toBeNull();
    expect(end.elicitation).toBeNull();
    for (const thread of Object.values(end.threads)) {
      expect(thread.running, thread.meta.id).toBe(false);
      expect(thread.composer).toBe("");
      expect(thread.state.error).toBeNull();
      for (const entry of thread.state.entries) {
        if (entry.kind === "tool") {
          expect(entry.result, entry.callId).toBeDefined();
        }
      }
    }
  });

  it("edits files the project has", () => {
    for (const { meta, state } of Object.values(end.threads)) {
      // Throws for an `old_string` that isn't in the file.
      const { files } = diffOf(state.entries, checkoutOf(meta.id).path);
      for (const file of files) expect(file.additions).toBeGreaterThan(0);
    }
  });

  it("comments on lines its diff shows", () => {
    for (const step of scene.steps) {
      if (step.kind !== "user" || step.action.type !== "write_comment") {
        continue;
      }
      const { path, startLine, endLine = startLine } = step.action;
      const id = step.thread ?? scene.thread.id;
      const { entries } = sceneStateAt(scene, step.at, EPOCH).threads[id].state;
      const checkout = checkoutOf(id).path;
      const file = diffOf(entries, checkout).files.find(
        (f) => f.path === `${checkout}/${path}`,
      );
      const target = { startLine, endLine, snippet: "" };
      expect(rowsOfComment(diffRows(file?.hunks ?? []), target)).not.toBeNull();
    }
  });

  it("names threads and epics the project has", () => {
    const { id } = scene.thread;
    expect(id === PROJECT_THREAD || threadById(id)?.title).toBeTruthy();
    if (threadById(id)) {
      expect(scene.thread.title).toBe(threadById(id)?.title);
    }
    for (const { epic } of scene.board ?? []) {
      if (epic) expect(EPICS.map((e) => e.id)).toContain(epic);
    }
  });

  // The page is public.
  it("holds only made-up paths and no addresses", () => {
    const text = JSON.stringify(scene);
    for (const [, user] of text.matchAll(/\/(?:home|Users)\/([^/"\s\\]+)/g)) {
      expect(user).toBe("you");
    }
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
  });

  it("has usage limits that reset after it ends", () => {
    for (const step of scene.steps) {
      if (step.kind !== "event" || step.event.type !== "rate_limit") continue;
      const left = (step.event.payload?.resetAt ?? 0) - EPOCH;
      expect(left).toBeGreaterThan(sceneDuration(scene) + 60_000);
      expect(left).toBeLessThan(60 * 60_000);
    }
  });
});
