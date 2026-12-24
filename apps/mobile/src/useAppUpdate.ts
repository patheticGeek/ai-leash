import {
  type AppRelease,
  appReleases,
  type GithubRelease,
  isCheckDue,
  newestOf,
  RELEASES_API_URL,
  recordCheck,
  releaseAsset,
  releasesPageUrl,
  type UpdateCheck,
  type UpdateNotice,
  updateNotice,
} from "@ai-leash/core/releases";
import { useUiHost } from "@ai-leash/ui/host";
import type { PreviewedUpdate } from "@ai-leash/ui/mobile";
import { useEffect, useState } from "react";

const TIMEOUT_MS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Shared by the app's screens: the takeover's webview reads it too.
const STORAGE_KEY = "ai-leash.update-check";

/** This app's releases; null when GitHub can't say. */
async function fetchReleases(): Promise<AppRelease[] | null> {
  try {
    const response = await fetch(RELEASES_API_URL, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return appReleases((await response.json()) as GithubRelease[], "android");
  } catch {
    return null;
  }
}

function loadCheck(): UpdateCheck | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? (JSON.parse(saved) as UpdateCheck) : null;
  } catch {
    return null;
  }
}

// Only the APK of each is kept.
function saveCheck(check: UpdateCheck) {
  const newer = check.newer.map((r) => ({
    ...r,
    assets: r.assets.filter((a) => a.name.endsWith(".apk")),
  }));
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...check, newer }));
}

/** A made-up check that's `level` behind, for the previews. */
function previewCheck(version: string, level: PreviewedUpdate, now: number) {
  const days = { banner: 8, reminder: 16, required: 22 }[level];
  const next = (n: number) =>
    version.replace(/\d+$/, (last) => String(Number(last) + n));
  const newer = [1, 2, 3].map((n) => ({
    version: next(n),
    publishedAt: new Date(now - (days - n + 1) * DAY_MS).toISOString(),
    assets: [],
  }));
  return { version, checkedAt: now, newer };
}

/** Whether the app is behind its newest release, and how far. It looks when
 * the app opens and whenever it comes back to the front: the first time,
 * after an update, then at most once a day. A build from source never looks. */
export function useAppUpdate({
  version,
  isDevBuild,
  canCheck,
}: {
  version: string;
  isDevBuild: boolean;
  // Only one screen looks; the others read what it found.
  canCheck: boolean;
}) {
  const { openExternal } = useUiHost();
  const [check, setCheck] = useState(loadCheck);
  const [preview, setPreview] = useState<UpdateCheck | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!canCheck || isDevBuild) return;
    let isGone = false;
    const look = async () => {
      if (document.hidden) return;
      setNow(Date.now());
      const previous = loadCheck();
      if (!isCheckDue(previous, version, Date.now())) return;
      const releases = await fetchReleases();
      if (isGone || !releases) return;
      const next = recordCheck(previous, version, releases, Date.now());
      saveCheck(next);
      setCheck(next);
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      isGone = true;
      document.removeEventListener("visibilitychange", look);
    };
  }, [canCheck, isDevBuild, version]);

  const notice: UpdateNotice | null = updateNotice(
    preview ?? (isDevBuild ? null : check),
    version,
    now,
  );

  /** Opens the newest APK in the browser, or the releases page without one. */
  const download = async () => {
    const known = notice?.newest ?? null;
    const release =
      known && releaseAsset(known, "apk")
        ? known
        : newestOf((await fetchReleases()) ?? []);
    const apk = release && releaseAsset(release, "apk");
    openExternal(apk?.browser_download_url ?? releasesPageUrl("android"));
  };

  return {
    notice,
    now,
    download,
    showPreview: (level: PreviewedUpdate) =>
      setPreview(previewCheck(version, level, Date.now())),
    endPreview: () => setPreview(null),
    isPreview: preview !== null,
  };
}
