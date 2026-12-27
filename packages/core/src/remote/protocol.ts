/** The newest version of the messages (`Offer.protocol`) that each of the two
 * apps knows. It's a plain number: the next one is a breaking change. */
export interface ProtocolVersions {
  phone: number;
  computer: number;
}

/** One of the two apps: the one to update. */
export type ProtocolSide = keyof ProtocolVersions;

/** The app that's behind the other. They may still have a version in common,
 * and speak that: then what the newer one adds is missing until the other is
 * updated. Null when neither is, or the computer hasn't said yet. */
export function olderApp(
  versions: ProtocolVersions | null | undefined,
): ProtocolSide | null {
  if (!versions || versions.phone === versions.computer) return null;
  return versions.phone < versions.computer ? "phone" : "computer";
}
