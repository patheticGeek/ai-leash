import { sceneStateAt } from "@ai-leash/core/demo";
import { expect, it } from "vitest";
import { EPOCH, SCENES } from "../playback/scenes";
import { quotasOf } from "./quota";

function fiveHour(id: string, ms: number) {
  const scene = SCENES.find((s) => s.id === id);
  if (!scene) throw new Error(`no scene ${id}`);
  const shown = sceneStateAt(scene, ms, EPOCH);
  const [claude] = quotasOf({ scene, shown });
  return { meter: claude.snapshot.pools[0].meters[0], shown };
}

it("reaches the 5-hour limit when the scene does, with its reset", () => {
  expect(fiveHour("auto-resume", 9000).meter.status).toBe("warning");
  const { meter, shown } = fiveHour("auto-resume", 9200);
  expect(meter).toMatchObject({ usedPercent: 100, status: "exceeded" });
  expect(Date.parse(meter.resetsAt ?? "") / 1000).toBe(
    shown.threads.release.state.info.rateLimit?.resetsAt,
  );
  expect(fiveHour("agent", 9200).meter.status).toBe("ok");
});
