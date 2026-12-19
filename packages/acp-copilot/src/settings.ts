/**
 * The adapter's defaults. Each one is a setting passed in at launch (a
 * `--flag=value` on the bin) and always sent to the SDK explicitly, never
 * left to a runtime or account default that could change under us. Every
 * value names its source; none are made up.
 */
export interface CopilotSettings {
  /**
   * Which Copilot runs the sessions. `path`: the user's installed `copilot`
   * (`COPILOT_CLI_PATH` when set, else found on `PATH`), spawned as a child
   * process over stdio (`RuntimeConnection.forSpawnedStdio({ path })`,
   * PLAN.md Wave 7.3: "runs the user's CLI 1.0.129, protocolVersion 4, 16
   * models; with a path the SDK skips `ensureRuntimeBundle`"), so sessions
   * use the user's own Copilot login and config, and nothing of the SDK's
   * platform runtime is needed. `bundled`: the SDK's in-process runtime
   * (its platform package and koffi, what the SDK uses with no connection
   * given: "The default when no connection or environment override is
   * supplied", `RuntimeConnection` in `dist/types.d.ts`); AI Leash's bundle
   * doesn't ship those. Or an absolute path to a `copilot`.
   */
  executable: "path" | "bundled" | string;
  /**
   * Copilot's own memory (`state.memory.enabled`). Off: AI Leash's memory
   * is the only one (PLAN.md decision Q12). Probed in
   * `playground/sdk-probes/findings/copilot-config.md` §8: off is the
   * runtime default *for this account*, and `enabled: true` writes to
   * GitHub's cloud memory service, so it is set explicitly.
   */
  memory: boolean;
  /**
   * Autopilot continuation (`execution.autopilot`). Off (PLAN.md, Wave 6
   * "Autopilot off"). The SDK's default is on: "Defaults to true for SDK
   * sessions" and "defaults to five" continuations (`AutopilotOptions` in
   * `@microsoft/copilot-sdk` 2.0.15 `dist/generated/rpc.d.ts`). Off sends
   * `{continuationEnabled: false, maxContinues: 0}` ("Zero allows none").
   * The adapter never switches the session into autopilot mode either.
   */
  autopilot: boolean;
  /**
   * Infinite sessions (`state.infiniteSessions`), with the SDK's documented
   * values: `enabled` "@default true", `backgroundCompactionThreshold`
   * "@default 0.80", `bufferExhaustionThreshold` "@default 0.95"
   * (`InfiniteSessionConfig`, `dist/types.d.ts`).
   */
  infiniteSessions: boolean;
  compactionThreshold: number;
  bufferExhaustionThreshold: number;
  /**
   * How `ask_user` questions reach the user. `elicitation` (PLAN.md, Wave 6:
   * `askUserVariant: 'elicitation'` → `elicitation/create`): one form per
   * call with multi-select, verified in `copilot-interactions.md` §3. `off`
   * registers no question handler, so the SDK's `ask_user` isn't offered.
   */
  askUser: "elicitation" | "off";
}

export const DEFAULT_SETTINGS: CopilotSettings = {
  executable: "path",
  memory: false,
  autopilot: false,
  infiniteSessions: true,
  compactionThreshold: 0.8,
  bufferExhaustionThreshold: 0.95,
  askUser: "elicitation",
};

interface Flag {
  key: keyof CopilotSettings;
  help: string;
  parse(value: string): CopilotSettings[keyof CopilotSettings] | undefined;
}

const onOff = (v: string) =>
  v === "on" ? true : v === "off" ? false : undefined;
const ratio = (v: string) => {
  const n = Number(v);
  return v.trim() !== "" && Number.isFinite(n) && n > 0 && n <= 1
    ? n
    : undefined;
};

const FLAGS: Record<string, Flag> = {
  "copilot-executable": {
    key: "executable",
    help: "path|bundled|<absolute path>",
    parse: (v) =>
      v === "path" ||
      v === "bundled" ||
      v.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(v)
        ? v
        : undefined,
  },
  memory: { key: "memory", help: "on|off", parse: onOff },
  autopilot: { key: "autopilot", help: "on|off", parse: onOff },
  "infinite-sessions": {
    key: "infiniteSessions",
    help: "on|off",
    parse: onOff,
  },
  "compaction-threshold": {
    key: "compactionThreshold",
    help: "a ratio in (0, 1]",
    parse: ratio,
  },
  "buffer-exhaustion-threshold": {
    key: "bufferExhaustionThreshold",
    help: "a ratio in (0, 1]",
    parse: ratio,
  },
  "ask-user": {
    key: "askUser",
    help: "elicitation|off",
    parse: (v) => (v === "elicitation" || v === "off" ? v : undefined),
  },
};

/** `--name=value` flags over the defaults. Throws on anything it doesn't know. */
export function parseSettings(argv: readonly string[]): CopilotSettings {
  const out: CopilotSettings = { ...DEFAULT_SETTINGS };
  for (const arg of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(arg);
    const flag = m?.[1] ? FLAGS[m[1]] : undefined;
    if (!m || !flag)
      throw new Error(
        `Unknown argument ${arg}. Settings: ${Object.entries(FLAGS)
          .map(([n, f]) => `--${n}=${f.help}`)
          .join(", ")}`,
      );
    const value = flag.parse(m[2] ?? "");
    if (value === undefined)
      throw new Error(`--${m[1]} must be ${flag.help}, not "${m[2]}"`);
    (out as unknown as Record<string, unknown>)[flag.key] = value;
  }
  if (out.compactionThreshold > out.bufferExhaustionThreshold)
    throw new Error(
      "--compaction-threshold must not be above --buffer-exhaustion-threshold",
    );
  return out;
}
