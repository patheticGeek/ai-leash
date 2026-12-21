import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/tauriApi", () => ({ api: {} }));
vi.mock("../lib/useTauriEvent", () => ({ useTauriEvent: vi.fn() }));

const { invalidateUsage } = await import("./usage");
const { qk } = await import("./keys");

describe("invalidateUsage", () => {
  it("marks a closed hover card's figures out of date", async () => {
    // The nav panel's hover card read the thread's spend, then closed: its query
    // has no observer left when the side thread's turn ends.
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 30_000 } },
    });
    client.setQueryData(qk.ownerUsage("owner"), { subAgents: {} });
    client.setQueryData(qk.usageReport(0, 1), []);
    client.setQueryData(qk.quotaSnapshots, []);

    await invalidateUsage(client);

    // So the card reads it again when it next opens, within the stale time.
    expect(client.getQueryState(qk.ownerUsage("owner"))?.isInvalidated).toBe(
      true,
    );
    expect(client.getQueryState(qk.usageReport(0, 1))?.isInvalidated).toBe(
      true,
    );
    expect(client.getQueryState(qk.quotaSnapshots)?.isInvalidated).toBe(false);
  });
});
