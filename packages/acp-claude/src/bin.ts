#!/usr/bin/env node
import { createRequire } from "node:module";
import { runStdio } from "@ai-leash/acp-core";
import {
  forkSession,
  getSessionMessages,
  listSessions,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import { ClaudeEngine, type ClaudeSdk } from "./engine.js";
import { parseSettings } from "./settings.js";

const { version } = createRequire(import.meta.url)("../package.json") as {
  version: string;
};

// Launch settings (`--claude-executable=bundled`, …): each default and its
// source is in `settings.ts`. Bad flags stop the adapter before it speaks ACP.
let settings: ReturnType<typeof parseSettings>;
try {
  settings = parseSettings(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`leash-acp-claude: ${(err as Error).message}\n`);
  process.exit(2);
}

const sdk = {
  query: (params) => query(params),
  listSessions,
  getSessionMessages,
  forkSession,
} as ClaudeSdk;

const engine = new ClaudeEngine({
  sdk,
  version,
  settings,
  // stdout is the ACP stream: diagnostics go to stderr only.
  log: (line) => process.stderr.write(`${line}\n`),
});

// Fail before speaking ACP when Claude Code can't be found.
try {
  engine.executable();
} catch (err) {
  process.stderr.write(`leash-acp-claude: ${(err as Error).message}\n`);
  process.exit(2);
}

await runStdio(engine);
