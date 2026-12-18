#!/usr/bin/env node
import { createRequire } from "node:module";
import { runStdio } from "@ai-leash/acp-core";
import { CopilotClient } from "@microsoft/copilot-sdk";
import { CopilotEngine } from "./engine.js";

const { version } = createRequire(import.meta.url)("../package.json") as {
  version: string;
};

// `coding-agent` is the mode every probe ran in (playground/sdk-probes).
const engine = new CopilotEngine({
  client: () => new CopilotClient({ mode: "coding-agent" }),
  version,
});

await runStdio(engine);
