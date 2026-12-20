import type { QuotaMeter, QuotaPool } from "@ai-leash/acp-core";
import type { SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";

/**
 * Claude Code's usage limits as ACP quota pools, one snapshot for the whole
 * adapter (the limits belong to the login, not to a session). Two sources
 * fill it:
 *
 * - `rate_limit_event`s, from every session's turns. Each names the window
 *   that limits the request (or crossed a warning), with its status, and
 *   only a warning carries its usage. Its `unifiedWindows`, which the SDK's
 *   types leave out, adds the status and usage of every window Claude Code
 *   measured (`{ seven_day: { utilization: 0.17, resetsAt, status } }`).
 * - The SDK's usage read (`/usage`'s data, `usage_EXPERIMENTAL_…`), through
 *   any open session's query, after each event and on `quota/status`: every
 *   window's usage to a tenth of a percent, the weekly window of each
 *   model, and the extra usage credits. The SDK marks it experimental, so a
 *   read that fails, times out or has another shape keeps the last good one.
 *
 * Pools, meters and labels match `claude-agent-acp`'s (`quota-status.js`),
 * so a client sees the same quota from either adapter. The plan's 5-hour
 * and weekly meters are marked `primary` (our extension): the two a client
 * shows when it has room for little. A window leaves the snapshot once it
 * resets; before the first event or read the snapshot is empty.
 */

/** How long a usage read may take before the last good one stays. */
export const USAGE_READ_TIMEOUT_MS = 5_000;

const PLAN = {
  poolId: "plan",
  label: "Plan usage",
  url: "https://claude.ai/settings/usage",
};
const EXTRA_USAGE = { poolId: "extra_usage", label: "Extra usage" };

interface MeterSpec {
  pool: { poolId: string; label: string; url?: string };
  meterId: string;
  label: string;
  window?: string;
  primary?: boolean;
}

/** A model's weekly window ("Opus", "Sonnet", or a name the read gives). */
function weekly(model: string): MeterSpec {
  return {
    pool: {
      poolId: `seven_day_${model.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
      label: `${model} weekly`,
    },
    meterId: "seven_day",
    label: "Weekly limit",
    window: "P7D",
  };
}

type WindowType = NonNullable<SDKRateLimitInfo["rateLimitType"]>;

/** The meter of each window an event names, in display order. */
export const WINDOWS: Record<WindowType, MeterSpec> = {
  five_hour: {
    pool: PLAN,
    meterId: "five_hour",
    label: "5-hour limit",
    window: "PT5H",
    primary: true,
  },
  seven_day: {
    pool: PLAN,
    meterId: "seven_day",
    label: "Weekly limit",
    window: "P7D",
    primary: true,
  },
  seven_day_overage_included: {
    pool: PLAN,
    meterId: "seven_day_overage_included",
    label: "Weekly limit (overage included)",
    window: "P7D",
  },
  seven_day_opus: weekly("Opus"),
  seven_day_sonnet: weekly("Sonnet"),
  overage: {
    pool: EXTRA_USAGE,
    meterId: "monthly_cap",
    label: "Monthly spend limit",
  },
};

const STATUS = {
  allowed: "ok",
  allowed_warning: "warning",
  rejected: "exceeded",
} as const;

type EventStatus = keyof typeof STATUS;

/** What the events said about one window. */
interface EventWindow {
  status?: EventStatus;
  /** A fraction: 0.9 is 90%. */
  utilization?: number;
  /** Unix seconds. */
  resetsAt?: number;
  /** How many reads had started when it came in. */
  afterRead: number;
}

/** One window of a usage read (percentages, ISO times). */
export interface ReadWindow {
  utilization: number | null;
  utilization_precise?: number | null;
  resets_at: string | null;
}

/** The parts of a usage read's `rate_limits` used here. */
export interface ReadLimits {
  five_hour?: ReadWindow | null;
  seven_day?: ReadWindow | null;
  seven_day_opus?: ReadWindow | null;
  seven_day_sonnet?: ReadWindow | null;
  model_scoped?: (ReadWindow & { display_name: string })[];
  extra_usage?: {
    is_enabled: boolean;
    monthly_limit: number | null;
    used_credits: number | null;
    utilization: number | null;
    currency?: string | null;
  } | null;
}

/** Why Claude Code says extra usage can't be used, in the user's words. */
const OVERAGE_OFF: Partial<
  Record<NonNullable<SDKRateLimitInfo["overageDisabledReason"]>, string>
> = {
  overage_not_provisioned: "Not set up for this account",
  org_level_disabled: "Turned off by your organization",
  org_level_disabled_until: "Paused by your organization",
  org_service_level_disabled: "Turned off by your organization",
  seat_tier_level_disabled: "Not available on your seat",
  member_level_disabled: "Turned off for your account",
  seat_tier_zero_credit_limit: "No credit limit on your seat",
  group_zero_credit_limit: "No credit limit for your group",
  member_zero_credit_limit: "No credit limit for your account",
  no_limits_configured: "No limits set up",
};

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function eventStatus(v: unknown): EventStatus | undefined {
  return typeof v === "string" && v in STATUS ? (v as EventStatus) : undefined;
}

function readWindow(v: unknown): ReadWindow | null | undefined {
  if (v === null || v === undefined) return v;
  if (typeof v !== "object") throw new Error("a window isn't an object");
  const w = v as Record<string, unknown>;
  const pct = (x: unknown) =>
    x === null || x === undefined || (isNumber(x) && x >= 0);
  if (!pct(w.utilization) || !pct(w.utilization_precise))
    throw new Error("a window's utilization isn't a percentage");
  if (w.resets_at !== null && typeof w.resets_at !== "string")
    throw new Error("a window's resets_at isn't a time");
  return {
    utilization: (w.utilization as number | null | undefined) ?? null,
    ...(isNumber(w.utilization_precise)
      ? { utilization_precise: w.utilization_precise }
      : {}),
    resets_at: (w.resets_at as string | null | undefined) ?? null,
  };
}

/**
 * A usage read's `rate_limits` (`null`: the login has none, an API key or a
 * missing profile scope), checked field by field since the API is
 * experimental. Throws on another shape.
 */
export function parseUsageRead(value: unknown): ReadLimits | null {
  if (!value || typeof value !== "object") throw new Error("not an object");
  const limits = (value as Record<string, unknown>).rate_limits;
  if (limits === null || limits === undefined) return null;
  if (typeof limits !== "object")
    throw new Error("rate_limits isn't an object");
  const l = limits as Record<string, unknown>;
  const out: ReadLimits = {};
  for (const key of [
    "five_hour",
    "seven_day",
    "seven_day_opus",
    "seven_day_sonnet",
  ] as const) {
    const w = readWindow(l[key]);
    if (w !== undefined) out[key] = w;
  }
  if (Array.isArray(l.model_scoped))
    out.model_scoped = l.model_scoped.flatMap((row) => {
      const w = readWindow(row);
      const name = (row as Record<string, unknown> | null)?.display_name;
      return w && typeof name === "string"
        ? [{ ...w, display_name: name }]
        : [];
    });
  const extra = l.extra_usage;
  if (extra && typeof extra === "object") {
    const e = extra as Record<string, unknown>;
    if (typeof e.is_enabled !== "boolean")
      throw new Error("extra_usage.is_enabled isn't a boolean");
    const num = (x: unknown) => (isNumber(x) ? x : null);
    out.extra_usage = {
      is_enabled: e.is_enabled,
      monthly_limit: num(e.monthly_limit),
      used_credits: num(e.used_credits),
      utilization: num(e.utilization),
      currency: typeof e.currency === "string" ? e.currency : null,
    };
  } else if (extra === null) out.extra_usage = null;
  return out;
}

/** The weekly window of each model in a read: `model_scoped`, else Opus and Sonnet. */
function modelWindows(
  l: ReadLimits,
): { model: string; window?: ReadWindow | null }[] {
  return l.model_scoped?.length
    ? l.model_scoped.map((w) => ({ model: w.display_name, window: w }))
    : [
        { model: "Opus", window: l.seven_day_opus },
        { model: "Sonnet", window: l.seven_day_sonnet },
      ];
}

/** Unix seconds as RFC 3339. */
function iso(seconds: number | undefined): string | undefined {
  return isNumber(seconds) ? new Date(seconds * 1000).toISOString() : undefined;
}

/** A currency's minor-unit digits (2 for USD), when Intl knows it. */
function minorDigits(currency: string): number | undefined {
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits;
  } catch {
    return undefined;
  }
}

/** The parts of a query the usage read goes through. */
export interface UsageReader {
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(opts?: {
    skipBehaviors?: boolean;
  }): Promise<unknown>;
}

export class ClaudeQuota {
  /** The latest event per window. */
  private readonly windows = new Map<WindowType, EventWindow>();
  /** The latest event that said anything about extra usage. */
  private overage?: SDKRateLimitInfo;
  /** The last good read's limits (`null`: the login has none). */
  private read?: ReadLimits | null;
  /** Reads started, and the latest-started one that was kept. */
  private reads = 0;
  private kept = 0;
  private readonly listeners = new Set<(pools: QuotaPool[]) => void>();
  private sent = "[]";

  constructor(
    /** A query to read through, when a session has one open. */
    private readonly query: () => UsageReader | undefined,
    private readonly log: (line: string) => void = () => {},
    private readonly now: () => number = Date.now,
    private readonly timeoutMs = USAGE_READ_TIMEOUT_MS,
  ) {}

  watch(listener: (pools: QuotaPool[]) => void): void {
    this.listeners.add(listener);
  }

  /**
   * A `rate_limit_event`: pushes the snapshot if it changed, then starts a
   * read for the usage the limits moved to (returned, for tests).
   */
  noteRateLimit(info: SDKRateLimitInfo): Promise<void> {
    const afterRead = this.reads;
    const named: EventWindow = {
      ...(eventStatus(info.status) ? { status: info.status } : {}),
      ...(isNumber(info.utilization) ? { utilization: info.utilization } : {}),
      ...(isNumber(info.resetsAt) ? { resetsAt: info.resetsAt } : {}),
      afterRead,
    };
    if (info.rateLimitType) this.setWindow(info.rateLimitType, named);
    const unified = (info as { unifiedWindows?: unknown }).unifiedWindows;
    if (unified && typeof unified === "object")
      for (const [type, value] of Object.entries(unified)) {
        if (!(type in WINDOWS) || !value || typeof value !== "object") continue;
        const v = value as Record<string, unknown>;
        const entry: EventWindow = {
          ...(eventStatus(v.status) ? { status: eventStatus(v.status) } : {}),
          ...(isNumber(v.utilization) ? { utilization: v.utilization } : {}),
          ...(isNumber(v.resetsAt) ? { resetsAt: v.resetsAt } : {}),
          afterRead,
        };
        // The window the event names keeps its own fields, and takes what
        // it lacks (an allowed window's usage) from its entry.
        this.setWindow(
          type as WindowType,
          type === info.rateLimitType ? { ...entry, ...named } : entry,
        );
      }
    if (
      info.overageStatus !== undefined ||
      info.overageDisabledReason !== undefined ||
      info.overageEnabled !== undefined
    ) {
      this.overage = info;
      if (info.rateLimitType !== "overage" && info.overageStatus)
        this.setWindow("overage", {
          status: info.overageStatus,
          ...(isNumber(info.overageResetsAt)
            ? { resetsAt: info.overageResetsAt }
            : {}),
          afterRead,
        });
    }
    this.push();
    return this.readUsage();
  }

  /**
   * Only a warning carries a window's usage: a later event of the same
   * window (same reset) without one keeps it.
   */
  private setWindow(type: WindowType, next: EventWindow): void {
    const old = this.windows.get(type);
    this.windows.set(
      type,
      next.utilization === undefined &&
        old?.utilization !== undefined &&
        old.resetsAt === next.resetsAt
        ? { ...next, utilization: old.utilization }
        : next,
    );
  }

  /** `quota/status`: the snapshot after a fresh read. */
  async status(): Promise<QuotaPool[]> {
    await this.readUsage();
    return this.snapshot();
  }

  /** Reads the usage through an open query; a failed read keeps the last. */
  async readUsage(): Promise<void> {
    const q = this.query();
    const read = q?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (!q || !read) return;
    const run = ++this.reads;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        read.call(q, { skipBehaviors: true }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`no answer in ${this.timeoutMs} ms`)),
            this.timeoutMs,
          );
        }),
      ]);
      const limits = parseUsageRead(value);
      // A read that started earlier never replaces a later one.
      if (run < this.kept) return;
      this.kept = run;
      this.read = limits;
      this.push();
    } catch (err) {
      this.log(
        `acp-claude: couldn't read the account usage, keeping the last read: ${String(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** The whole snapshot, plan meters first, then each model's, then extra usage. */
  snapshot(): QuotaPool[] {
    const nowSec = this.now() / 1000;
    for (const [type, w] of this.windows)
      if (w.resetsAt !== undefined && w.resetsAt <= nowSec)
        this.windows.delete(type);
    type Row = { spec: MeterSpec; event?: EventWindow; read?: ReadWindow };
    const rows = new Map<string, Row>();
    const row = (spec: MeterSpec): Row => {
      const key = `${spec.pool.poolId}/${spec.meterId}`;
      const found = rows.get(key);
      if (found) return found;
      const r: Row = { spec };
      rows.set(key, r);
      return r;
    };
    for (const spec of Object.values(WINDOWS))
      if (spec.pool !== EXTRA_USAGE) row(spec);
    for (const [type, w] of this.windows)
      if (type !== "overage") row(WINDOWS[type]).event = w;
    const l = this.read;
    if (l)
      for (const { spec, window } of [
        { spec: WINDOWS.five_hour, window: l.five_hour },
        { spec: WINDOWS.seven_day, window: l.seven_day },
        ...modelWindows(l).map((m) => ({
          spec: weekly(m.model),
          window: m.window,
        })),
      ]) {
        if (window?.utilization == null) continue;
        if (window.resets_at && Date.parse(window.resets_at) <= this.now())
          continue;
        row(spec).read = window;
      }
    const pools = new Map<string, QuotaPool>();
    for (const { spec, event, read } of rows.values()) {
      if (!event && !read) continue;
      let pool = pools.get(spec.pool.poolId);
      if (!pool) {
        pool = { ...spec.pool, state: "available", meters: [] };
        pools.set(spec.pool.poolId, pool);
      }
      const m = this.meter(spec, event, read);
      pool.meters.push(m);
      if (m.status === "exceeded") pool.state = "exhausted";
    }
    const extra = this.extraUsage();
    return [...pools.values(), ...(extra ? [extra] : [])];
  }

  private meter(
    spec: MeterSpec,
    event: EventWindow | undefined,
    read:
      | {
          utilization: number | null;
          utilization_precise?: number | null;
          resets_at: string | null;
        }
      | undefined,
  ): QuotaMeter {
    const eventPct =
      event?.utilization !== undefined ? event.utilization * 100 : undefined;
    const readPct = read?.utilization_precise ?? read?.utilization ?? undefined;
    // A warning or a refusal newer than the last kept read is the latest
    // word; otherwise the read is more precise than an event's whole
    // percent, and an event fills in only where no read has the window.
    const fresh =
      (event?.status === "allowed_warning" || event?.status === "rejected") &&
      event.afterRead >= this.kept;
    const pct =
      fresh && eventPct !== undefined ? eventPct : (readPct ?? eventPct);
    // A read's reset moves by under a second between reads: whole seconds
    // match the events and keep a repeated read from pushing a new snapshot.
    const resetsAt =
      iso(event?.resetsAt) ??
      (read?.resets_at
        ? iso(Math.round(Date.parse(read.resets_at) / 1000))
        : undefined);
    const status = event?.status
      ? STATUS[event.status]
      : (read?.utilization ?? 0) >= 100
        ? "exceeded"
        : undefined;
    return {
      meterId: spec.meterId,
      label: spec.label,
      ...(pct !== undefined ? { usedPercent: Math.round(pct * 10) / 10 } : {}),
      ...(spec.window ? { window: spec.window } : {}),
      ...(resetsAt ? { resetsAt } : {}),
      ...(status ? { status } : {}),
      ...(spec.primary ? { meta: { primary: true } } : {}),
    };
  }

  /** Extra usage: the events' overage fields and the read's credits. */
  private extraUsage(): QuotaPool | undefined {
    const credits = this.read?.extra_usage ?? undefined;
    const reason = this.overage?.overageDisabledReason;
    const off = reason ? OVERAGE_OFF[reason] : undefined;
    const event = this.windows.get("overage");
    if (off || credits?.is_enabled === false)
      return {
        ...EXTRA_USAGE,
        ...(off ? { description: off } : {}),
        state: "unavailable",
        meters: [],
      };
    if (
      !credits &&
      !event &&
      reason !== "out_of_credits" &&
      !this.overage?.overageEnabled
    )
      return undefined;
    const meters: QuotaMeter[] = [];
    if (credits || event) {
      const m = this.meter(
        WINDOWS.overage,
        event,
        credits
          ? { utilization: credits.utilization, resets_at: null }
          : undefined,
      );
      // Credits come in the currency's minor unit: 1240 is 12.40 USD.
      const currency = credits?.currency ?? undefined;
      const digits = currency ? minorDigits(currency) : undefined;
      const major = (minor: number | null | undefined) =>
        digits === undefined || minor == null
          ? undefined
          : minor / 10 ** digits;
      const used = major(credits?.used_credits);
      const limit = major(credits?.monthly_limit);
      meters.push({
        ...m,
        ...(used !== undefined ? { used } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(currency && digits !== undefined
          ? { unit: currency.toUpperCase() }
          : {}),
      });
    }
    const exhausted =
      reason === "out_of_credits" || meters[0]?.status === "exceeded";
    return {
      ...EXTRA_USAGE,
      state: exhausted ? "exhausted" : "available",
      meters,
    };
  }

  private push(): void {
    const pools = this.snapshot();
    const json = JSON.stringify(pools);
    if (json === this.sent) return;
    this.sent = json;
    for (const l of this.listeners) l(pools);
  }
}
