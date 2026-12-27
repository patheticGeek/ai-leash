// The agents' quota in a scene: made-up levels, but for the
// 5-hour limit, which is at its end once the scene runs into it.

import type { QuotaMeterView } from "@ai-leash/core/types";
import type { UsageCardsProps } from "@ai-leash/ui/panels";
import type { DirectorState } from "../playback/director";
import { EPOCH } from "../playback/scenes";
import { limitReset } from "./sceneData";

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

type Level = Pick<QuotaMeterView, "usedPercent" | "status">;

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
      snapshot: {
        agentId: "claude",
        agentLabel: "Claude Code",
        receivedAt: EPOCH,
        pools: [
          {
            poolId: "plan",
            label: "Plan usage",
            meters: [
              {
                meterId: "five_hour",
                label: "5-hour limit",
                ...fiveHourLevel(resetAt !== null, isHit),
                resetsAt: iso(resetAt ?? EPOCH + 3 * HOUR),
                primary: true,
              },
              {
                meterId: "weekly",
                label: "Weekly limit",
                usedPercent: 54,
                status: "ok",
                resetsAt: iso(EPOCH + 80 * HOUR),
                primary: true,
              },
            ],
          },
        ],
      },
    },
    {
      name: "GitHub Copilot",
      snapshot: {
        agentId: "copilot",
        agentLabel: "GitHub Copilot",
        receivedAt: EPOCH,
        pools: [
          {
            poolId: "premium",
            label: "Premium requests",
            meters: [
              {
                meterId: "premium",
                label: "Premium requests",
                used: 412,
                limit: 1500,
                resetsAt: "2026-02-01T00:00:00Z",
                primary: true,
              },
            ],
          },
        ],
      },
    },
  ];
}
