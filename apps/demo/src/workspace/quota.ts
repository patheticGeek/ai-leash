// The agents' quota in a scene: made-up levels, but for the
// 5-hour limit, which is at its end once the scene runs into it.

import type { QuotaMeter } from "@ai-leash/core/types";
import type { UsageCardsProps } from "@ai-leash/ui/panels";
import type { DirectorState } from "../playback/director";
import { EPOCH } from "../playback/scenes";
import { limitReset } from "./sceneData";

const HOUR = 3_600_000;
const seconds = (ms: number) => ms / 1000;

type Level = Pick<QuotaMeter, "usedPercent" | "status">;

function fiveHourLevel(isScenesLimit: boolean, isHit: boolean): Level {
  if (isHit) return { usedPercent: 100, status: "exceeded" };
  return isScenesLimit
    ? { usedPercent: 96, status: "warning" }
    : { usedPercent: 38, status: "ok" };
}

export function quotasOf({
  scene,
  shown,
}: Pick<DirectorState, "scene" | "shown">): UsageCardsProps["agents"] {
  const resetAt = limitReset(scene);
  const isHit = Object.values(shown.threads).some(
    (t) => t.state.info.rateLimit,
  );
  return [
    {
      name: "Claude Code",
      quota: {
        agent: { id: "claude", name: "Claude Code" },
        asOf: seconds(EPOCH),
        pools: [
          {
            id: "plan",
            label: "Plan usage",
            meters: [
              {
                id: "five_hour",
                label: "5-hour limit",
                ...fiveHourLevel(resetAt !== null, isHit),
                resetsAt: seconds(resetAt ?? EPOCH + 3 * HOUR),
                isPrimary: true,
              },
              {
                id: "weekly",
                label: "Weekly limit",
                usedPercent: 54,
                status: "ok",
                resetsAt: seconds(EPOCH + 80 * HOUR),
                isPrimary: true,
              },
            ],
          },
        ],
      },
    },
    {
      name: "GitHub Copilot",
      quota: {
        agent: { id: "copilot", name: "GitHub Copilot" },
        asOf: seconds(EPOCH),
        pools: [
          {
            id: "premium",
            label: "Premium requests",
            meters: [
              {
                id: "premium",
                label: "Premium requests",
                used: 412,
                limit: 1500,
                resetsAt: seconds(Date.UTC(2026, 1, 1)),
                isPrimary: true,
              },
            ],
          },
        ],
      },
    },
  ];
}
