import { type AppRelease, isNewerVersion, newestOf } from "./releases.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** At most this often, unless the app was updated since. */
const CHECK_EVERY_MS = DAY_MS;
/** An older check isn't trusted: the phone may have been offline that long. */
const CHECK_TRUSTED_MS = 7 * DAY_MS;

// How long an update has been out before the app asks for it, and how.
const BANNER_AFTER_MS = 7 * DAY_MS;
const BANNER_AFTER_VERSIONS = 2;
const REMINDER_AFTER_MS = 14 * DAY_MS;
const REQUIRED_AFTER_MS = 21 * DAY_MS;

/** What the app remembers of its last look at the releases. */
export interface UpdateCheck {
  /** The app's version when it looked. */
  version: string;
  /** Milliseconds since the epoch. */
  checkedAt: number;
  /** The releases newer than `version`, from this look and the earlier ones:
   * the list GitHub gives is only the latest few. */
  newer: AppRelease[];
}

/** The app is checked when it opens: the first time, after an update, and
 * then once a day. */
export function isCheckDue(
  check: UpdateCheck | null,
  version: string,
  now: number,
): boolean {
  return (
    check === null ||
    check.version !== version ||
    now - check.checkedAt >= CHECK_EVERY_MS
  );
}

/** The check after fetching `releases`. */
export function recordCheck(
  previous: UpdateCheck | null,
  version: string,
  releases: readonly AppRelease[],
  now: number,
): UpdateCheck {
  const byVersion = new Map<string, AppRelease>();
  const earlier = previous?.version === version ? previous.newer : [];
  for (const release of [...earlier, ...releases]) {
    if (isNewerVersion(release.version, version)) {
      byVersion.set(release.version, release);
    }
  }
  return { version, checkedAt: now, newer: [...byVersion.values()] };
}

/** Known to be the newest, from a check that's recent enough to trust. */
export function isUpToDate(
  check: UpdateCheck | null,
  version: string,
  now: number,
): boolean {
  return (
    check !== null &&
    check.version === version &&
    now - check.checkedAt <= CHECK_TRUSTED_MS &&
    !check.newer.some((r) => isNewerVersion(r.version, version))
  );
}

/** How hard the app asks: a banner on the home screen, a reminder it can put
 * off, or not letting it be used until it's updated. */
export type UpdateLevel = "none" | "banner" | "reminder" | "required";

export interface UpdateNotice {
  level: UpdateLevel;
  newest: AppRelease;
  /** How many versions newer there are. */
  behind: number;
  /** Since the first of them came out, in milliseconds since the epoch; null
   * when GitHub didn't say. */
  outSince: number | null;
  /** Until the app stops being usable, for a reminder: at least 1. */
  daysLeft: number | null;
}

/** Null while the app is up to date, or nothing recent is known. */
export function updateNotice(
  check: UpdateCheck | null,
  version: string,
  now: number,
): UpdateNotice | null {
  if (!check || check.version !== version) return null;
  if (now - check.checkedAt > CHECK_TRUSTED_MS) return null;
  const newer = check.newer.filter((r) => isNewerVersion(r.version, version));
  const newest = newestOf(newer);
  if (!newest) return null;

  const times = newer
    .map((r) => (r.publishedAt ? Date.parse(r.publishedAt) : Number.NaN))
    .filter((t) => !Number.isNaN(t));
  const outSince = times.length > 0 ? Math.min(...times) : null;
  const age = outSince === null ? 0 : now - outSince;

  let level: UpdateLevel = "none";
  if (age > REQUIRED_AFTER_MS) level = "required";
  else if (age > REMINDER_AFTER_MS) level = "reminder";
  else if (newer.length >= BANNER_AFTER_VERSIONS || age > BANNER_AFTER_MS) {
    level = "banner";
  }
  return {
    level,
    newest,
    behind: newer.length,
    outSince,
    daysLeft:
      level === "reminder"
        ? Math.max(1, Math.ceil((REQUIRED_AFTER_MS - age) / DAY_MS))
        : null,
  };
}
