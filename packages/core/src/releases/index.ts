// @ai-leash/core/releases: which GitHub release of the desktop or the phone app
// is the newest, its files, and which of them someone's computer takes. The
// website's download page and the phone app fetch the list themselves.

export type { Platform, PlatformHints } from "./platform.ts";
export { detectPlatform } from "./platform.ts";
export type {
  AppRelease,
  GithubRelease,
  ReleaseApp,
  ReleaseAsset,
  ReleaseFile,
} from "./releases.ts";
export {
  describeAsset,
  isNewerVersion,
  newestRelease,
  RELEASES_API_URL,
  releaseAsset,
  releasesPageUrl,
} from "./releases.ts";
