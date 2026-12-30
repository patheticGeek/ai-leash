import { formatBytes } from "../text/format.ts";

const REPO = "patheticGeek/ai-leash";

/** Every app's latest releases; needs no token, for 60 requests an hour. */
export const RELEASES_API_URL = `https://api.github.com/repos/${REPO}/releases?per_page=50`;

/** Each has its own releases in the repo. */
export type ReleaseApp = "desktop" | "android";

/** GitHub's page with one app's releases. */
export const releasesPageUrl = (app: ReleaseApp) =>
  `https://github.com/${REPO}/releases?q=${app}&expanded=true`;

export interface ReleaseAsset {
  name: string;
  /** In bytes. */
  size: number;
  browser_download_url: string;
}

/** What's used of a release in GitHub's API. */
export interface GithubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets: ReleaseAsset[];
}

export interface AppRelease {
  /** Without the tag's prefix: `0.2.2001`. */
  version: string;
  /** ISO 8601. */
  publishedAt: string | null;
  assets: ReleaseAsset[];
}

// The desktop's were `v<version>` before the phone app had its own: those
// count only while there's no other.
const TAG_PREFIXES: Record<ReleaseApp, readonly string[]> = {
  desktop: ["desktop-v", "v"],
  android: ["android-v"],
};

const VERSION = /^\d+(\.\d+)+$/;

export function isNewerVersion(version: string, than: string): boolean {
  const a = version.split(".").map(Number);
  const b = than.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** The app's published releases, in the list's order. */
export function appReleases(
  releases: readonly GithubRelease[],
  app: ReleaseApp,
): AppRelease[] {
  const published = releases.filter((r) => !r.draft && !r.prerelease);
  for (const prefix of TAG_PREFIXES[app]) {
    const found: AppRelease[] = [];
    for (const { tag_name, published_at, assets } of published) {
      const version = tag_name.slice(prefix.length);
      if (!tag_name.startsWith(prefix) || !VERSION.test(version)) continue;
      found.push({ version, publishedAt: published_at, assets });
    }
    if (found.length > 0) return found;
  }
  return [];
}

/** The app's release with the highest version. Builds can finish out of order,
 * so it isn't always the first in the list. */
export function newestRelease(
  releases: readonly GithubRelease[],
  app: ReleaseApp,
): AppRelease | null {
  return newestOf(appReleases(releases, app));
}

export const newestOf = (releases: readonly AppRelease[]): AppRelease | null =>
  releases.reduce<AppRelease | null>(
    (newest, r) =>
      newest && !isNewerVersion(r.version, newest.version) ? newest : r,
    null,
  );

// The ends of the names the build workflows give them, such as
// `ai-leash_v0.2.2001_81f4811_x86_64-setup.exe`.
const FILE_ENDINGS = {
  deb: /\.deb$/,
  tarGz: /\.tar\.gz$/,
  exe: /\.exe$/,
  dmgAppleSilicon: /(aarch64|arm64)\.dmg$/,
  dmgIntel: /(x86_64|x64)\.dmg$/,
  apk: /\.apk$/,
};

export type ReleaseFile = keyof typeof FILE_ENDINGS;

/** Undefined when the release doesn't have it. */
export const releaseAsset = (
  release: AppRelease,
  file: ReleaseFile,
): ReleaseAsset | undefined =>
  release.assets.find(({ name }) => FILE_ENDINGS[file].test(name));

/** What it's for and how big it is: "15 MB · x86_64". */
export function describeAsset({ name, size }: ReleaseAsset): string {
  let processor: string | undefined;
  if (/x86_64|x64/.test(name)) processor = "x86_64";
  else if (/aarch64|arm64/.test(name)) {
    processor = FILE_ENDINGS.dmgAppleSilicon.test(name)
      ? "Apple silicon"
      : "arm64";
  }
  return [formatBytes(size), processor].filter(Boolean).join(" · ");
}
