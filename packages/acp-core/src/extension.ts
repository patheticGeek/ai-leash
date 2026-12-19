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

/** What an agent built on acp-core advertises under `capabilities._meta`. */
export interface ExtensionAdvertisement {
  version: number;
  /** Notifications the agent sends when the client opts in. */
  notifications: string[];
}

export function extensionAdvertisement(): Record<string, unknown> {
  const ad: ExtensionAdvertisement = {
    version: EXT_VERSION,
    notifications: [LEDGER_NOTIFICATION],
  };
  return { [EXT_NAMESPACE]: ad };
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
