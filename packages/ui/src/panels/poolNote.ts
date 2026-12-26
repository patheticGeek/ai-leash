import type { QuotaPool } from "@ai-leash/core/types";

/** What there is to say of a pool besides its meters. */
export function poolNote(pool: QuotaPool): string | null {
  const state =
    pool.state === "exhausted"
      ? "Used up"
      : pool.state === "unavailable"
        ? "Unavailable"
        : null;
  return [pool.description, state].filter(Boolean).join(" · ") || null;
}
