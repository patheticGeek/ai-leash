import { execFileSync } from "node:child_process";

/** The user's own `claude`, rather than the binary bundled with the SDK. */
export const CLAUDE =
  process.env.CLAUDE_BIN ??
  execFileSync("which", ["claude"], { encoding: "utf8" }).trim();
