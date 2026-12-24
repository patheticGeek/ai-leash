import type { QuotaSnapshot } from "@ai-leash/core/types";
import { useEffect, useState } from "react";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";

const NONE: QuotaSnapshot[] = [];

/** How much of its limits each of the computer's agents has used, read each time
 * it's looked at (`isShown`). None from a computer that's too old to say. */
export function useQuotas(
  { api }: ThreadHost,
  { features, phase }: ComputerLink,
  isShown: boolean,
): QuotaSnapshot[] {
  const [quotas, setQuotas] = useState(NONE);
  const canAsk =
    isShown && phase === "connected" && features?.includes("usage") === true;
  useEffect(() => {
    if (!canAsk) return;
    let isStale = false;
    api.usage.listQuotas().then(
      (next) => {
        if (!isStale) setQuotas(next);
      },
      // What there was stays: it says when it's from.
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [api, canAsk]);
  return quotas;
}
