import { expect, it } from "vitest";
import type { AcpDebugEvent } from "../../store";
import { latestAcpSessionId } from "./acpSessionId";

const event = (threadId: string, event: string, payload: unknown) =>
  ({ threadId, event, payload }) as AcpDebugEvent;

it("is what the agent last called the thread's session", () => {
  const events = [
    event("t1", "session/new/response", { sessionId: "old" }),
    event("t1", "session/load", { sessionId: "new", mcpServers: [] }),
    event("t1", "session/prompt", { sessionId: "other" }),
    event("t2", "session/resume", { sessionId: "another" }),
  ];
  expect(latestAcpSessionId(events, "t1")).toBe("new");
  expect(latestAcpSessionId(events, "t2")).toBe("another");
  expect(latestAcpSessionId(events, "t3")).toBeUndefined();
  expect(latestAcpSessionId(events, null)).toBeUndefined();
});
