import {
  createScenarioPlayer,
  type PlayerState,
  SCENARIO_VERSION,
  sceneDuration,
  sceneStateAt,
} from "@ai-leash/core/demo";
import { isTurnRunning, type PanelEntry } from "@ai-leash/core/transcript";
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

// An entry in a line: its id, what it is, and how it starts.
function line(entry: PanelEntry): string {
  const start = (text: string | undefined) =>
    JSON.stringify(text?.split("\n")[0].slice(0, 60) ?? null);
  const say = (...parts: (string | number)[]) =>
    [entry.id, entry.kind, ...parts].filter((p) => p !== "").join(" ");
  switch (entry.kind) {
    case "text":
    case "note": {
      const from = entry.from ? `from ${entry.from}` : "";
      const who = entry.kind === "text" ? entry.role : (entry.notice ?? "");
      return say(who, from, entry.content.length, start(entry.content));
    }
    case "thinking":
    case "status":
      return say(entry.content.length, start(entry.content));
    case "tool": {
      const jobs = entry.subAgents?.map((a) => a.threadId) ?? [];
      return say(entry.name, start(entry.result), ...jobs);
    }
    case "plan": {
      const { plan } = entry;
      if (plan.kind === "items") return say(...plan.items.map((i) => i.status));
      return plan.kind === "text"
        ? say(plan.approval ?? "", start(plan.text))
        : say(plan.kind);
    }
    case "agent_switch": {
      const { from, to, handoff, note } = entry.change;
      return say(from.agent, to.agent, handoff ?? "", start(note));
    }
    case "compaction":
      return say(start(entry.summary));
    case "turn_start":
      return say(entry.turn?.seconds ?? "");
  }
}

describe.each(SCENES.map((s) => [s.id, s] as const))("%s", (_, scene) => {
  const end = sceneStateAt(scene, sceneDuration(scene), EPOCH);

  it("plays to its end", () => {
    const { clock, advance, pending } = createFakeClock();
    let last: PlayerState | undefined;
    const player = createScenarioPlayer({
      scenario: {
        version: SCENARIO_VERSION,
        title: scene.title,
        scenes: [scene],
      },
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

  // As they were when the scenes were recorded, before threads had items
  // with ids: a change here is one in what every thread shows.
  it("leaves the transcripts it always has", () => {
    const transcripts = Object.fromEntries(
      Object.entries({
        ...Object.fromEntries(
          Object.entries(end.threads).map(([id, t]) => [id, t.state]),
        ),
        ...end.subAgents,
      }).map(([id, { entries }]) => [id, entries.map(line)]),
    );
    expect(transcripts).toMatchSnapshot();
  });

  it("leaves nothing half done", () => {
    expect(end.permission).toBeNull();
    expect(end.elicitation).toBeNull();
    for (const thread of Object.values(end.threads)) {
      expect(isTurnRunning(thread.state), thread.meta.id).toBe(false);
      expect(thread.composer).toBe("");
      expect(thread.state.info.errors).toBeUndefined();
      for (const entry of thread.state.entries) {
        if (entry.kind === "tool") {
          expect(entry.result, entry.id).toBeDefined();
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
      const left = (step.event.payload?.resetsAt ?? 0) * 1000 - EPOCH;
      expect(left).toBeGreaterThan(sceneDuration(scene) + 60_000);
      expect(left).toBeLessThan(60 * 60_000);
    }
  });
});
