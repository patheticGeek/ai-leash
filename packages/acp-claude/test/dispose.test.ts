import { describe, expect, it } from "vitest";
import { harness, loadFixture, openV2, promptV2 } from "./replay.js";

describe("when the client hangs up", () => {
  it("every open session's Claude Code process is closed", async () => {
    const h = harness(loadFixture("shell-live"));
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    expect(h.sdk.sessions.length).toBeGreaterThan(0);
    expect(h.sdk.sessions.some((q) => !q.closed)).toBe(true);
    // What `runStdio` does once the connection closes.
    await h.engine.dispose();
    expect(h.sdk.sessions.every((q) => q.closed)).toBe(true);
    expect(h.engine.sessions.size).toBe(0);
  });
});
