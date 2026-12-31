/**
 * AI Leash's own ACP extension, for the gaps standard ACP v2 (and its
 * unstable drafts) leave open. Follows v2 extensibility: a reverse-DNS
 * namespace from the site's domain (ai-leash.pgd.sh), custom methods and
 * notifications prefixed with `_`, and advertised in `capabilities._meta`,
 * never as direct capability properties. Plain ACP peers ignore it. Drop each
 * part once ACP standardises it.
 */
export const EXT_NAMESPACE = "sh.pgd.ai-leash";

/** The extension's revision, advertised next to its features. */
export const EXT_VERSION = 1;

/** A custom method or notification name in our namespace. */
export function extMethod(name: string): `_${typeof EXT_NAMESPACE}/${string}` {
  return `_${EXT_NAMESPACE}/${name}`;
}

/**
 * One record per model call: measured tokens, latency and the vendor's
 * billing unit. Sent only to clients that advertise the `ledger` feature.
 */
export const LEDGER_NOTIFICATION = extMethod("ledger");

/**
 * The prospective-config preview: the config options a new session would
 * start with, given some picks, without creating a session. Advertised only
 * when the engine can answer it.
 */
export const CONFIG_PREVIEW_METHOD = extMethod("config/preview");

/**
 * Experimental history methods (input to the portable-history design):
 * a session's fork boundaries, and forking at one. Nothing is re-run.
 */
export const HISTORY_BOUNDARIES_METHOD = extMethod("history/boundaries");
export const HISTORY_FORK_METHOD = extMethod("history/fork");

/**
 * Fields the agent sets under `_meta["sh.pgd.ai-leash"]` on what it sends.
 * Informational: a client that ignores them loses nothing it needs.
 *
 * - `planApproval` (on a `plan_update`'s Markdown plan): where a plan-mode
 *   proposal stands, `"pending" | "approved" | "rejected"` (`PlanApproval`).
 *   The approval itself is still asked with `session/request_permission`.
 * - `progress` (on a `tool_call_update`): a running call's progress line.
 * - Anything an engine adds to a notice or a cost (`meta`).
 */
export const PLAN_APPROVAL_FIELD = "planApproval";

/**
 * `primary: true` under `_meta["sh.pgd.ai-leash"]` on a `quota/status`
 * meter: one of the few meters that sum up the account's quota at a glance
 * (a client with room for only a bar or two shows these, in snapshot order).
 * Standard ACP has no such field; the other meters are details.
 */
export const QUOTA_PRIMARY_FIELD = "primary";

/**
 * A field a client may set under `_meta["sh.pgd.ai-leash"]` on the selected
 * outcome of a `session/request_permission` response: `feedback`, the
 * user's words with their answer (why a plan was rejected, what to change).
 * Engines pass it on to the vendor (`PermissionAnswer.feedback`).
 */
export const PERMISSION_FEEDBACK_FIELD = "feedback";

/**
 * Fields the agent sets under `_meta["sh.pgd.ai-leash"]` inside an
 * `elicitation/create` form, for what ACP's schema has no place for. A form
 * reads right without them.
 *
 * - `preview` (on an option, an `EnumOption`): Markdown or plain text laid out
 *   for a monospace font, such as a mockup or a snippet, to show while the
 *   option is the picked one.
 * - `header` (on a property): the question's topic in a word or two, when
 *   `title` is the question itself.
 * - `otherFor` (on a string property): the name of the choice this is the
 *   free-text "Other" answer to. It takes the pick's place, or in a
 *   multi-select joins the picks.
 * - `isMessageFiller: true` (on the schema): `message`, which ACP requires,
 *   says nothing the questions don't.
 */
export const QUESTION_PREVIEW_FIELD = "preview";
export const QUESTION_HEADER_FIELD = "header";
export const QUESTION_OTHER_FIELD = "otherFor";
export const QUESTION_FILLER_FIELD = "isMessageFiller";

/**
 * Fields a client may set under `_meta["sh.pgd.ai-leash"]` on `session/new`
 * (and `session/resume`, for `systemPromptIncludes`):
 *
 * - `systemPromptIncludes: ["projectInstructions"]`: the `systemPrompt` it
 *   sends already carries the project's instruction files, so the agent
 *   shouldn't load its own copy.
 * - `clientProvides`: tools the client gives the agent that replace the
 *   vendor's own, which the agent then turns off so the model can't pick
 *   them instead: `"subAgents"` (AI Leash's `spawn_sub_agent` and co.),
 *   `"messaging"` (its `send_message` / `list_chats`), and `"fileEdits"`
 *   (its `edit_files`), only for an agent that lists it (`replaces`).
 * - `seedHistory: HistoryEntry[]` (experimental, `session/new` only):
 *   history to import before the first prompt. Tool calls in it are never
 *   re-run.
 */
export interface SessionSetupMeta {
  systemPromptIncludes?: string[];
  clientProvides?: string[];
  seedHistory?: unknown[];
}

/** What an agent built on acp-core advertises under `capabilities._meta`. */
export interface ExtensionAdvertisement {
  version: number;
  /** Notifications the agent sends when the client opts in. */
  notifications: string[];
  /** Custom methods the agent answers. */
  methods: string[];
  /** `session/new` `_meta` fields the agent reads (`SessionSetupMeta`). */
  sessionSetup: string[];
  /**
   * What the agent takes in `clientProvides` beside `"subAgents"` and
   * `"messaging"`. The client gives it these tools only then: an agent that
   * kept its own as well would have two of each.
   */
  replaces?: string[];
}

export function extensionAdvertisement(
  features: {
    configPreview?: boolean;
    history?: boolean;
    /** The engine takes `seedHistory` (defaults to `history`). */
    seeds?: boolean;
    fileEdits?: boolean;
  } = {},
): Record<string, unknown> {
  const ad: ExtensionAdvertisement = {
    version: EXT_VERSION,
    notifications: [LEDGER_NOTIFICATION],
    methods: [
      ...(features.configPreview ? [CONFIG_PREVIEW_METHOD] : []),
      ...(features.history
        ? [HISTORY_BOUNDARIES_METHOD, HISTORY_FORK_METHOD]
        : []),
    ],
    sessionSetup: [
      "systemPromptIncludes",
      "clientProvides",
      ...((features.seeds ?? features.history) ? ["seedHistory"] : []),
    ],
    ...(features.fileEdits ? { replaces: ["fileEdits"] } : {}),
  };
  return { [EXT_NAMESPACE]: ad };
}

/** Our fields from a request's `_meta`, or `{}`. */
export function setupMeta(
  meta: Record<string, unknown> | null | undefined,
): SessionSetupMeta {
  const ours = meta?.[EXT_NAMESPACE];
  if (!ours || typeof ours !== "object") return {};
  const o = ours as Record<string, unknown>;
  return {
    ...(Array.isArray(o.systemPromptIncludes)
      ? {
          systemPromptIncludes: o.systemPromptIncludes.filter(
            (x): x is string => typeof x === "string",
          ),
        }
      : {}),
    ...(Array.isArray(o.clientProvides)
      ? {
          clientProvides: o.clientProvides.filter(
            (x): x is string => typeof x === "string",
          ),
        }
      : {}),
    ...(Array.isArray(o.seedHistory) ? { seedHistory: o.seedHistory } : {}),
  };
}

/**
 * Whether a client opted into one of our features. A client opts in by
 * listing the feature under `capabilities._meta["sh.pgd.ai-leash"]`, e.g.
 * `{ "sh.pgd.ai-leash": { "ledger": true } }`.
 */
export function clientSupports(
  meta: Record<string, unknown> | null | undefined,
  feature: "ledger",
): boolean {
  const ours = meta?.[EXT_NAMESPACE];
  if (!ours || typeof ours !== "object") return false;
  return Boolean((ours as Record<string, unknown>)[feature]);
}
