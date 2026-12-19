#!/usr/bin/env node
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { runStdio } from "@ai-leash/acp-core";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";
import { CopilotEngine } from "./engine.js";
import { copilotExecutable } from "./runtime.js";
import { parseSettings } from "./settings.js";

// The bundle AI Leash ships (`apps/desktop/scripts/bundle-adapters.mjs`)
// has no package.json beside it, so the version is written into it.
declare const LEASH_ADAPTER_VERSION: string | undefined;
const version =
  typeof LEASH_ADAPTER_VERSION === "string"
    ? LEASH_ADAPTER_VERSION
    : (
        createRequire(import.meta.url)("../package.json") as {
          version: string;
        }
      ).version;

// Launch settings (`--memory=off`, …): each default and its source is in
// `settings.ts`. Bad flags stop the adapter before it speaks ACP.
let settings: ReturnType<typeof parseSettings>;
try {
  settings = parseSettings(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`leash-acp-copilot: ${(err as Error).message}\n`);
  process.exit(2);
}

// Fail before speaking ACP when the Copilot CLI can't be found.
let cli: string | undefined;
try {
  cli = copilotExecutable(settings.executable, process.env);
} catch (err) {
  process.stderr.write(`leash-acp-copilot: ${(err as Error).message}\n`);
  process.exit(2);
}

/** `copilot --version`'s version number, for the protocol-mismatch notice. */
function cliVersion(): Promise<string | undefined> {
  if (!cli) return Promise.resolve(undefined);
  return new Promise((resolve) =>
    execFile(cli as string, ["--version"], { timeout: 10_000 }, (err, out) =>
      resolve(err ? undefined : /\d+\.\d+\.\d+\S*/.exec(out)?.[0]),
    ),
  );
}

// `coding-agent` is the mode every probe ran in (playground/sdk-probes).
const engine = new CopilotEngine({
  client: () =>
    new CopilotClient({
      mode: "coding-agent",
      ...(cli
        ? { runtime: RuntimeConnection.forSpawnedStdio({ path: cli }) }
        : {}),
    }),
  version,
  settings,
  // stdout is the ACP stream: diagnostics go to stderr only.
  log: (line) => process.stderr.write(`${line}\n`),
  cliVersion,
});

await runStdio(engine);
