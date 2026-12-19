/**
 * The adapter's defaults. Each one is a setting passed in at launch (a
 * `--flag=value` on the bin) and always given to the SDK explicitly, never
 * left to a runtime or settings-file default that could change under us.
 * Every value names its source; none are made up.
 */

/** Claude Code's settings files (`SettingSource` in the SDK). */
export type SettingSource = "user" | "project" | "local";

export interface ClaudeSettings {
  /**
   * Which Claude Code runs the session (`pathToClaudeCodeExecutable`).
   * `path`: the user's installed `claude`, found on `PATH`, as every probe
   * ran (`playground/sdk-probes`, `acp-adapters-verified.md` "Versions to
   * pin": "`pathToClaudeCodeExecutable` = the user's `claude`"), so the
   * session sees the same Claude Code, models and authentication as the
   * user's terminal. `bundled`: the SDK's own copy (its platform package,
   * what the SDK uses when the option is left out: "Uses the built-in
   * executable if not specified", `sdk.d.ts`); its model catalog differs
   * from the installed CLI's (`claude-config.md` §5). Or an absolute path.
   */
  executable: "path" | "bundled" | string;
  /**
   * Claude Code settings files to load (`settingSources`). None: AI Leash
   * owns the instructions, memory and permissions (PLAN.md Wave 7
   * "`settingSources: []`"). Leaving the option out loads user, project
   * and local settings, their hooks and `CLAUDE.md` (`claude-config.md` §3).
   */
  settingSources: SettingSource[];
  /**
   * Claude Code's own auto-memory. Off: AI Leash's memory is the only one
   * (PLAN.md decision Q12). `settingSources: []` alone still loads it
   * (`claude-config.md` §3); off sets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`,
   * verified to drop it.
   */
  autoMemory: boolean;
  /**
   * Fold the working folder's `AGENTS.md` into the system prompt when the
   * client's prompt doesn't carry the project's instructions. Claude Code
   * never reads `AGENTS.md` under any `settingSources` (`claude-config.md`
   * §3), so on is the only way it gets them; AI Leash sends them itself
   * (`systemPromptIncludes`), so this only matters for other clients.
   */
  agentsMd: boolean;
  /**
   * A spending cap per query, in USD (`maxBudgetUsd`). None: the SDK's own
   * default, which has no cap (the option is unset by default, `sdk.d.ts`:
   * "The query will stop if this budget is exceeded").
   */
  maxBudgetUsd?: number;
  /**
   * Model(s) to fall back to when the chosen one is overloaded or
   * unavailable (`fallbackModel`). None: the SDK's own default (unset, no
   * fallback; `sdk.d.ts`).
   */
  fallbackModel?: string;
  /**
   * How `AskUserQuestion` reaches the user. `elicitation` (PLAN.md Wave 7:
   * "`AskUserQuestion` → `elicitation/create`"): one form per call,
   * verified in `claude-interactions.md` §3. `off` removes the tool
   * (`disallowedTools`), so Claude doesn't ask.
   */
  askUser: "elicitation" | "off";
}

export const DEFAULT_SETTINGS: ClaudeSettings = {
  executable: "path",
  settingSources: [],
  autoMemory: false,
  agentsMd: true,
  askUser: "elicitation",
};

interface Flag {
  key: keyof ClaudeSettings;
  help: string;
  parse(value: string): ClaudeSettings[keyof ClaudeSettings] | undefined;
  /** `none` clears an optional setting. */
  optional?: boolean;
}

const onOff = (v: string) =>
  v === "on" ? true : v === "off" ? false : undefined;

const SOURCES: readonly SettingSource[] = ["user", "project", "local"];

const FLAGS: Record<string, Flag> = {
  "claude-executable": {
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
  "setting-sources": {
    key: "settingSources",
    help: "none|<user,project,local>",
    parse: (v) => {
      if (v === "none") return [];
      const list = v.split(",").map((s) => s.trim());
      return list.every((s) => (SOURCES as string[]).includes(s))
        ? [...new Set(list as SettingSource[])]
        : undefined;
    },
  },
  "auto-memory": { key: "autoMemory", help: "on|off", parse: onOff },
  "agents-md": { key: "agentsMd", help: "on|off", parse: onOff },
  "max-budget-usd": {
    key: "maxBudgetUsd",
    help: "none|<a positive number>",
    optional: true,
    parse: (v) => {
      const n = Number(v);
      return v.trim() !== "" && Number.isFinite(n) && n > 0 ? n : undefined;
    },
  },
  "fallback-model": {
    key: "fallbackModel",
    help: "none|<model id or alias>",
    optional: true,
    parse: (v) => (v.trim() ? v.trim() : undefined),
  },
  "ask-user": {
    key: "askUser",
    help: "elicitation|off",
    parse: (v) => (v === "elicitation" || v === "off" ? v : undefined),
  },
};

/** `--name=value` flags over the defaults. Throws on anything it doesn't know. */
export function parseSettings(argv: readonly string[]): ClaudeSettings {
  const out: ClaudeSettings = { ...DEFAULT_SETTINGS };
  const record = out as unknown as Record<string, unknown>;
  for (const arg of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(arg);
    const flag = m?.[1] ? FLAGS[m[1]] : undefined;
    if (!m || !flag)
      throw new Error(
        `Unknown argument ${arg}. Settings: ${Object.entries(FLAGS)
          .map(([n, f]) => `--${n}=${f.help}`)
          .join(", ")}`,
      );
    const raw = m[2] ?? "";
    if (flag.optional && raw === "none") {
      delete record[flag.key];
      continue;
    }
    const value = flag.parse(raw);
    if (value === undefined)
      throw new Error(`--${m[1]} must be ${flag.help}, not "${raw}"`);
    record[flag.key] = value;
  }
  return out;
}
