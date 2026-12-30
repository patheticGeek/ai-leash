import { sceneDuration } from "@ai-leash/core/demo";
import { expect, it } from "vitest";
import { SCENES } from "../playback/scenes";
import { paneAt } from "./narrow";

// Each change of pane as the scene plays, sampled every 100 ms.
function panesOf(id: string) {
  const scene = SCENES.find((s) => s.id === id);
  if (!scene) throw new Error(`no scene ${id}`);
  const panes: string[] = [];
  for (let ms = 0; ms <= sceneDuration(scene); ms += 100) {
    const pane = paneAt(scene, ms);
    if (pane !== panes.at(-1)) panes.push(pane);
  }
  return panes;
}

it.each([
  ["agent", ["centre", "side"]],
  ["review", ["centre", "side", "centre"]],
  ["board", ["centre", "side", "centre"]],
  ["connected-threads", ["centre"]],
  ["switch-agents", ["centre"]],
  ["mockups", ["centre"]],
  ["side-thread", ["centre", "side"]],
  ["auto-resume", ["centre"]],
  ["distraction-killer", ["centre"]],
  ["palette", ["centre"]],
])("follows %s", (id, panes) => {
  expect(panesOf(id)).toEqual(panes);
});

it("covers every scene", () => {
  expect(SCENES).toHaveLength(10);
});
