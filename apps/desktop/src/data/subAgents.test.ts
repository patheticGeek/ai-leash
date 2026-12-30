import type { SubAgent } from "@ai-leash/core/types";
import { expect, it, vi } from "vitest";
import { request, tell, tellAnew } from "../lib/fakeHost";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";
import { SUB_AGENTS } from "./subAgents";
import { foundThreadQuery } from "./threads";

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const agent = (state: SubAgent["state"]): SubAgent => ({
  id: "sub",
  ownerThreadId: "main",
  description: "Look",
  state,
  model: "m",
  startedAt: 1,
});

it("has a sub-agent as it was told last, whatever was asked before", async () => {
  tellAnew("sub_agents", { subAgents: [agent("running")] });
  const release = SUB_AGENTS.hold("main");
  let answer = (_found: object) => {};
  request.mockImplementationOnce(
    () => new Promise((resolve) => (answer = resolve)),
  );
  queryClient.removeQueries({ queryKey: qk.foundThread("sub") });
  const found = queryClient.fetchQuery(foundThreadQuery("sub"));
  tell("sub_agents", { type: "changed", subAgents: [agent("finished")] });
  answer({ subAgent: agent("running") });
  expect(await found).toEqual({ subAgent: agent("finished") });
  const { queryKey } = SUB_AGENTS.query("main");
  const told = queryClient.getQueryData(queryKey)?.value;
  expect(told?.map(({ status }) => status)).toEqual(["done"]);
  release();
});
