import {
  type AppRelease,
  type GithubRelease,
  newestRelease,
  RELEASES_API_URL,
  releaseAsset,
  releasesPageUrl,
} from "@ai-leash/core/releases";
import { useUiHost } from "@ai-leash/ui/host";
import { useEffect, useState } from "react";

const TIMEOUT_MS = 10_000;

/** This app's newest release; null when GitHub can't say. */
async function fetchLatest(): Promise<AppRelease | null> {
  try {
    const response = await fetch(RELEASES_API_URL, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return newestRelease((await response.json()) as GithubRelease[], "android");
  } catch {
    return null;
  }
}

/** Looks the newest release up once, when the screen that shows it opens. */
export function useLatestApp() {
  const { openExternal } = useUiHost();
  const [latest, setLatest] = useState<AppRelease | null>(null);

  useEffect(() => {
    let isGone = false;
    fetchLatest().then((release) => {
      if (!isGone) setLatest(release);
    });
    return () => {
      isGone = true;
    };
  }, []);

  /** Opens its APK in the browser, or the releases page without one. */
  const download = async () => {
    // Not looked up yet, or the phone was offline then.
    const release = latest ?? (await fetchLatest());
    const apk = release && releaseAsset(release, "apk");
    openExternal(apk?.browser_download_url ?? releasesPageUrl("android"));
  };

  return { latest, download };
}
