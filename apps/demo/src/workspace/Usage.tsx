// The agents' quota cards, at the foot of the nav panel.

import { UsageCards } from "@ai-leash/ui/panels";
import { useHostClock } from "@ai-leash/ui/thread";
import type { DirectorState } from "../playback/director";
import { quotasOf } from "./quota";

export function Usage({
  scene,
  shown,
}: Pick<DirectorState, "scene" | "shown">) {
  const now = useHostClock(60_000);
  return <UsageCards agents={quotasOf({ scene, shown })} now={now} />;
}
