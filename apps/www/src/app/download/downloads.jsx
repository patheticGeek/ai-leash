"use client";

import { detectPlatform, newestRelease, RELEASES_API_URL, releaseAsset, releasesPageUrl } from "@ai-leash/core/releases";
import { Pre } from "nextra/components";
import { useEffect, useState, useSyncExternalStore } from "react";

const Command = ({ children }) => <Pre data-copy=""><code>{children}</code></Pre>;

// Each platform's files, the one for most people first, and how to install
// them. The steps are the README's (its Install section): change both.
const DESKTOP = [
  {
    id: "linux",
    name: "Linux",
    files: [
      {
        file: "deb",
        label: "Debian, Ubuntu (.deb)",
        big: "Download for Linux (.deb)",
        install: (
          <>
            <p>Then install it, in the folder it was downloaded to:</p>
            <Command>sudo apt install ./ai-leash_*.deb</Command>
          </>
        ),
      },
      {
        file: "tarGz",
        label: "Arch (.tar.gz)",
        install: (
          <>
            <p>Then install it, in the folder it was downloaded to:</p>
            <Command>{"tar xf ai-leash_*.tar.gz\ncd ai-leash-bin\nmakepkg -si"}</Command>
          </>
        ),
      },
    ],
  },
  {
    id: "macos",
    name: "macOS",
    files: [
      {
        file: "dmgAppleSilicon",
        label: "Apple silicon (.dmg)",
        big: "Download for macOS (Apple silicon)",
        install: (
          <>
            <p>Open it and drag AI Leash into Applications. It&apos;s not notarized, so the first launch needs a right-click → <strong>Open</strong>. If macOS still blocks it, run:</p>
            <Command>{"xattr -d com.apple.quarantine /Applications/AI\\ Leash.app"}</Command>
          </>
        ),
      },
      {
        file: "dmgIntel",
        label: "Intel (.dmg)",
        // Said once the release is known not to have it.
        missing: <p>There&apos;s no download for Intel Macs yet. You can <a href="/docs/#building-from-source">build it from source</a>.</p>,
      },
    ],
  },
  {
    id: "windows",
    name: "Windows",
    files: [
      {
        file: "exe",
        label: "Installer (.exe)",
        big: "Download for Windows (.exe)",
        install: <p>Run it. It&apos;s not signed, so SmartScreen warns first: choose <strong>More info</strong>, then <strong>Run anyway</strong>.</p>,
      },
    ],
  },
];

const ANDROID = {
  id: "android",
  name: "Android",
  app: "android",
  note: <p>A companion for your phone: a <a href="/docs/features/mobile/">remote for AI Leash on your computer</a>, which has to be running.</p>,
  files: [
    {
      file: "apk",
      label: "Phone app (.apk)",
      big: "Download for Android (.apk)",
      install: <p>Open it on your phone. Android asks once to allow installing apps from your browser.</p>,
    },
  ],
};

const readPlatform = () =>
  detectPlatform({
    userAgent: navigator.userAgent,
    platform: navigator.userAgentData?.platform,
    maxTouchPoints: navigator.maxTouchPoints,
  });
// Null in the exported HTML, which lists every platform.
const usePlatform = () => useSyncExternalStore(() => () => {}, readPlatform, () => null);

// The newest release of each app, once GitHub answered.
function useReleases() {
  const [releases, setReleases] = useState({ status: "loading", desktop: null, android: null });
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const response = await fetch(RELEASES_API_URL, { signal: controller.signal });
      // 403 or 429 past its hourly limit.
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const list = await response.json();
      setReleases({ status: "ready", desktop: newestRelease(list, "desktop"), android: newestRelease(list, "android") });
    };
    load().catch(() => {
      if (!controller.signal.aborted) setReleases({ status: "failed", desktop: null, android: null });
    });
    return () => controller.abort();
  }, []);
  return releases;
}

const formatDate = (iso) => new Date(iso).toLocaleDateString("en", { dateStyle: "long" });

function Version({ label = "Version", status, release }) {
  let text = "Looking up the latest version…";
  if (release) text = `${label} ${release.version}${release.publishedAt ? ` · ${formatDate(release.publishedAt)}` : ""}`;
  else if (status !== "loading") text = "Couldn’t look up the latest version. The buttons open the releases on GitHub instead.";
  return <p className="download-version" role="status">{text}</p>;
}

// Until the file is known, and if it never is, its button opens the app's
// releases on GitHub.
function Download({ entry, app = "desktop", releases, isBig = false }) {
  const { file, label, big, install, missing } = entry;
  const release = releases[app];
  const asset = release && releaseAsset(release, file);
  if (!asset && missing) return release ? <div className="download-file">{missing}</div> : null;
  const isOnGithub = !asset && releases.status !== "loading";
  return (
    <div className="download-file">
      <a className={`button ${isBig ? "button-primary" : "button-secondary"}`} href={asset?.browser_download_url ?? releasesPageUrl(app)}>
        {(isBig && big) || label} <span aria-hidden="true">{isOnGithub ? "↗" : "↓"}</span>
      </a>
      {install}
    </div>
  );
}

const Platforms = ({ platforms, releases }) => (
  <div className="download-platforms">
    {platforms.map(({ id, name, app, note, files }) => (
      <section className="download-platform" key={id} aria-labelledby={`download-${id}`}>
        <h3 id={`download-${id}`}>{name}</h3>
        <div>
          {note}
          {files.map((entry) => <Download key={entry.file} entry={entry} app={app} releases={releases} />)}
        </div>
      </section>
    ))}
  </div>
);

// What a phone gets first: its app is no use without a computer's.
function Phone({ platform, releases }) {
  return (
    <section className="download-main" aria-label="Phone app">
      <div className="download-companion">
        <strong>The phone app is a companion.</strong>
        <p>It&apos;s a remote for AI Leash on your computer, and does nothing without it running there.</p>
      </div>
      {platform === "ios" ? (
        <p className="download-soon">iOS: coming soon</p>
      ) : (
        <>
          <Download entry={ANDROID.files[0]} app="android" releases={releases} isBig />
          {releases.android && <Version label="Phone app version" release={releases.android} />}
        </>
      )}
    </section>
  );
}

export default function Downloads() {
  const platform = usePlatform();
  const releases = useReleases();
  const isPhone = platform === "android" || platform === "ios";
  const own = DESKTOP.find(({ id }) => id === platform);
  let heading = own ? "Other platforms" : "Choose your platform";
  if (isPhone) heading = "Install AI Leash on your computer first";
  return (
    <div className="download">
      <h1>Download AI Leash</h1>
      <Version label={isPhone ? "Desktop version" : "Version"} status={releases.status} release={releases.desktop} />
      {isPhone && <Phone platform={platform} releases={releases} />}
      {own && (
        <section className="download-main" aria-label={own.name}>
          {own.files.map((entry, i) => <Download key={entry.file} entry={entry} releases={releases} isBig={i === 0} />)}
        </section>
      )}
      <h2>{heading}</h2>
      <Platforms platforms={isPhone ? DESKTOP : [...DESKTOP.filter((p) => p !== own), ANDROID]} releases={releases} />
      <p className="download-all">All releases: <a href={releasesPageUrl("desktop")}>desktop ↗</a> <a href={releasesPageUrl("android")}>Android ↗</a></p>
    </div>
  );
}
