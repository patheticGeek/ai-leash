import { findOnPath, isExecutable } from "@ai-leash/acp-core";

/**
 * The Copilot CLI the SDK spawns (`RuntimeConnection.forSpawnedStdio`), or
 * `undefined` for the SDK's own in-process runtime (`bundled`). `path`
 * takes `COPILOT_CLI_PATH` when it's set (the SDK's own override, honoured
 * the same way), else `copilot` on `PATH`. Throws, saying what to do, when
 * there's no CLI to run.
 */
export function copilotExecutable(
  choice: string,
  env: Record<string, string | undefined>,
  which: (name: string) => string | undefined = (n) => findOnPath(n, env),
  executable: (path: string) => boolean = isExecutable,
): string | undefined {
  if (choice === "bundled") return undefined;
  if (choice === "path") {
    const override = env.COPILOT_CLI_PATH;
    if (override) {
      if (!executable(override))
        throw new Error(
          `GitHub Copilot CLI isn't at ${override} (COPILOT_CLI_PATH): no executable there.`,
        );
      return override;
    }
    const found = which("copilot");
    if (!found)
      throw new Error(
        "GitHub Copilot CLI isn't installed: no `copilot` on PATH. Install the GitHub Copilot CLI, or start the adapter with --copilot-executable=<path to copilot> (or set COPILOT_CLI_PATH).",
      );
    return found;
  }
  if (!executable(choice))
    throw new Error(
      `GitHub Copilot CLI isn't at ${choice} (--copilot-executable): no executable there.`,
    );
  return choice;
}

/**
 * What the SDK's protocol check (`SDK protocol version mismatch: SDK
 * supports versions 4-4, but server reports version 5. …`,
 * `@microsoft/copilot-sdk` 2.0.15 `dist/client.js`) means for the user:
 * their Copilot CLI updated itself past this adapter, or is older than
 * it. `undefined` for any other error.
 */
export function protocolMismatchMessage(
  err: unknown,
  cliVersion?: string,
): string | undefined {
  const text = err instanceof Error ? err.message : String(err);
  if (!text.includes("SDK protocol version mismatch")) return undefined;
  const supported = /supports versions (\d+)-(\d+)/.exec(text);
  const reported = /reports version (\d+)/.exec(text);
  const ours = supported
    ? supported[1] === supported[2]
      ? `protocol ${supported[1]}`
      : `protocols ${supported[1]}–${supported[2]}`
    : "a different protocol";
  const cli = cliVersion
    ? `Your Copilot CLI ${cliVersion}`
    : "Your Copilot CLI";
  const theirs = reported
    ? `speaks protocol ${reported[1]}`
    : "doesn't report a protocol version";
  return `${cli} ${theirs}, but this version of AI Leash supports ${ours}. Update AI Leash or your Copilot CLI.`;
}
