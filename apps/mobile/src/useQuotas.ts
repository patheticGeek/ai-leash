import type { RemoteThread } from "@ai-leash/core/remote";
import type { QuotaSnapshot } from "@ai-leash/core/types";
import { mainMeter, navPanelAgentIds } from "@ai-leash/core/workspace";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useDevicePreferences } from "./devicePreferences";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { parseStored, store, storedKey, subscribeStored } from "./stored";

const NONE: QuotaSnapshot[] = [];

/** How much of its limits each of the computer's agents has used, read each time
 * it's looked at (`isShown`), and again with another `version`. None from a
 * computer that's too old to say. */
export function useQuotas(
  { api }: ThreadHost,
  { features, phase }: ComputerLink,
  isShown: boolean,
  version = 0,
): QuotaSnapshot[] {
  const [read, setRead] = useState({ api, quotas: NONE });
  const canAsk =
    isShown && phase === "connected" && features?.includes("usage") === true;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says when to read again
  useEffect(() => {
    if (!canAsk) return;
    let isStale = false;
    api.usage.listQuotas().then(
      (quotas) => {
        if (!isStale) setRead({ api, quotas });
      },
      // What there was stays: it says when it's from.
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [api, canAsk, version]);
  // Not another computer's.
  return read.api === api ? read.quotas : NONE;
}

/** Which of the computer's agents have their limits on Home, by id; null until
 * some are picked (`navPanelAgentIds`). Two computers can have the same agent, so
 * it's kept for each. */
export function useLimitAgents(
  computerId: string,
): [string[] | null, (agentIds: string[]) => void] {
  const key = storedKey(computerId, "limits");
  const stored = useSyncExternalStore(subscribeStored, () =>
    localStorage.getItem(key),
  );
  const { agentIds } = useMemo(
    () =>
      parseStored<{ agentIds: string[] | null }>(stored, { agentIds: null }),
    [stored],
  );
  const pick = useCallback(
    (picked: string[]) => store(key, { agentIds: picked }),
    [key],
  );
  return [agentIds, pick];
}

/** How many times a turn has ended in these since they're looked at. */
function useTurnsEnded(threads: readonly RemoteThread[]): number {
  const running = threads.filter((t) => t.state === "running").map((t) => t.id);
  const [seen, setSeen] = useState({ running, ended: 0 });
  if (seen.running.join() === running.join()) return seen.ended;
  const hasEnded = seen.running.some((id) => !running.includes(id));
  const ended = seen.ended + (hasEnded ? 1 : 0);
  setSeen({ running, ended });
  return ended;
}

/** The limits on Home: every agent's, and those that it has room for. What's used
 * changes with a turn, so they're read again after each. */
export function useHomeLimits(host: ThreadHost, current: ComputerLink) {
  const { showUsageInSidebar } = useDevicePreferences();
  const [chosen] = useLimitAgents(current.id);
  const turnsEnded = useTurnsEnded(current.threads);
  const quotas = useQuotas(host, current, showUsageInSidebar, turnsEnded);
  if (!showUsageInSidebar) return { quotas, limits: NONE };
  const agents = quotas.filter((q) => mainMeter(q) !== null);
  const limits = navPanelAgentIds(agents, chosen).flatMap(
    (id) => agents.find((a) => a.agentId === id) ?? [],
  );
  return { quotas, limits };
}
