// @ai-leash/core/releases: which GitHub release of the desktop or the phone app
// is the newest, its files, which of them someone's computer takes, and how
// hard the phone app asks to be updated. The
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
  appReleases,
  describeAsset,
  isNewerVersion,
  newestOf,
  newestRelease,
  RELEASES_API_URL,
  releaseAsset,
  releasesPageUrl,
} from "./releases.ts";
export type { UpdateCheck, UpdateLevel, UpdateNotice } from "./updates.ts";
export {
  isCheckDue,
  isUpToDate,
  recordCheck,
  updateNotice,
} from "./updates.ts";
