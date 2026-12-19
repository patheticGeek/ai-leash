#!/usr/bin/env node
import { createRequire } from "node:module";
import { runStdio } from "@ai-leash/acp-core";
import { CopilotClient } from "@microsoft/copilot-sdk";
import { CopilotEngine } from "./engine.js";
import { parseSettings } from "./settings.js";

const { version } = createRequire(import.meta.url)("../package.json") as {
  version: string;
};

// Launch settings (`--memory=off`, …): each default and its source is in
// `settings.ts`. Bad flags stop the adapter before it speaks ACP.
let settings: ReturnType<typeof parseSettings>;
try {
  settings = parseSettings(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`leash-acp-copilot: ${(err as Error).message}\n`);
  process.exit(2);
}

// `coding-agent` is the mode every probe ran in (playground/sdk-probes).
const engine = new CopilotEngine({
  client: () => new CopilotClient({ mode: "coding-agent" }),
  version,
  settings,
  // stdout is the ACP stream: diagnostics go to stderr only.
  log: (line) => process.stderr.write(`${line}\n`),
});

await runStdio(engine);
