"use client";

import { describeAsset, detectPlatform, newestRelease, RELEASES_API_URL, releaseAsset, releasesPageUrl } from "@ai-leash/core/releases";
import { Pre } from "nextra/components";
import { useEffect, useState, useSyncExternalStore } from "react";
import PlatformIcon from "./platform-icon";

const Command = ({ children }) => <Pre data-copy=""><code>{children}</code></Pre>;

const INSTALL_DMG = (
  <>
    <p>Open it and drag AI Leash into Applications. It&apos;s not notarized, so the first launch needs a right-click → <strong>Open</strong>. If macOS still blocks it, run:</p>
    <Command>{"xattr -d com.apple.quarantine /Applications/AI\\ Leash.app"}</Command>
  </>
);

// Each platform's files, the one for most people first, and how to install
// them. The steps are the README's (its Install section): change both.
const DESKTOP = [
  {
    id: "linux",
    name: "Linux",
    files: [
      {
        file: "deb",
        format: ".deb",
        label: "Debian, Ubuntu (.deb)",
        big: "Download for Linux (.deb)",
        install: (
          <>
            <p>For Debian and Ubuntu. In the folder it was downloaded to, run:</p>
            <Command>sudo apt install ./ai-leash_*.deb</Command>
          </>
        ),
      },
      {
        file: "tarGz",
        format: "Arch .tar.gz",
        label: "Arch (.tar.gz)",
        big: "Download for Arch (.tar.gz)",
        install: (
          <>
            <p>For Arch. In the folder it was downloaded to, run:</p>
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
        format: "Apple silicon",
        label: "Apple silicon (.dmg)",
        big: "Download for macOS (Apple silicon)",
        install: INSTALL_DMG,
      },
      {
        file: "dmgIntel",
        format: "Intel",
        label: "Intel (.dmg)",
        big: "Download for macOS (Intel)",
        install: INSTALL_DMG,
        // Until a release has it.
        missing: <>Intel Macs: not yet. You can <a href="/docs/#building-from-source">build it from source</a>.</>,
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
  note: <>A <a href="/docs/features/mobile/">companion app</a>: it needs AI Leash on your computer.</>,
  more: "iOS: coming soon",
  files: [
    {
      file: "apk",
      label: "Phone app (.apk)",
      big: "Download for Android (.apk)",
      install: <p>Open it on your phone. Android asks once to allow installing apps from your browser.</p>,
    },
  ],
};

// From docs/features/threads.md, where each links to.
const NEEDS = [
  { title: "Claude Code or GitHub Copilot", description: "Their own command, claude or copilot, installed and signed in. AI Leash runs the one you have.", href: "/docs/features/threads/#built-in-agents" },
  { title: "Node.js, for those two", description: "Version 22.12 or later, or 20.19 or later of Node 20, on your PATH.", href: "/docs/features/threads/#built-in-agents" },
  { title: "Or a model of your choice", description: "From Ollama, or from any OpenAI-compatible service. These run on AI Leash’s own agent.", href: "/docs/features/threads/#native-agent-providers" },
  { title: "Or any ACP agent", description: "Add it in Settings with a name and the command that starts it.", href: "/docs/features/threads/#external-agents" },
];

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

// "v0.2.2001 · December 24, 2026", or why it isn't known.
function versionText({ status }, release) {
  if (release) return [`v${release.version}`, release.publishedAt && formatDate(release.publishedAt)].filter(Boolean).join(" · ");
  return status === "loading" ? "Looking up the latest version…" : "Couldn’t look up the latest version, so the buttons open the releases on GitHub";
}

const assetOf = (releases, app, { file }) => releases[app] && releaseAsset(releases[app], file);

// Until the file is known, and if it never is, its button opens the app's
// releases on GitHub.
function DownloadButton({ asset, app, releases, isBig, children }) {
  const isOnGithub = !asset && releases.status !== "loading";
  return (
    <>
      <a className={`button ${isBig ? "button-primary" : "button-secondary"}`} href={asset?.browser_download_url ?? releasesPageUrl(app)}>
        {children} <span aria-hidden="true">{isOnGithub ? "↗" : "↓"}</span>
      </a>
      {/* Keeps its line while it's looked up. */}
      <p className="download-details">{asset ? describeAsset(asset) : isOnGithub ? "On GitHub" : "…"}</p>
    </>
  );
}

function Formats({ files, value, onChange }) {
  return (
    <div className="download-formats" role="radiogroup" aria-label="Format">
      {files.map(({ file, format }) => (
        <label key={file}><input type="radio" name="format" checked={file === value} onChange={() => onChange(file)} />{format}</label>
      ))}
    </div>
  );
}

// The visitor's own platform.
function OwnPlatform({ platform, releases }) {
  const { id, name, files } = platform;
  const [picked, setPicked] = useState(files[0].file);
  // Whether there's one for Intel can't be told without the release.
  const shown = files.filter((f) => !f.missing || releases.status !== "failed");
  const entry = shown.find(({ file }) => file === picked) ?? shown[0];
  const asset = assetOf(releases, "desktop", entry);
  const isMissing = !asset && entry.missing;
  let saved = `Get the newest ${entry.label} from the releases on GitHub.`;
  if (asset) saved = `Your browser saves ${asset.name}.`;
  else if (releases.status === "loading") saved = "Looking up the newest file…";
  return (
    <section className="download-card" aria-labelledby="download-own">
      <div className="download-get">
        <div className="download-name"><PlatformIcon id={id} /><h2 id="download-own">{name}</h2><div className="section-kicker">DETECTED</div></div>
        {shown.length > 1 && <Formats files={shown} value={entry.file} onChange={setPicked} />}
        {isMissing ? <p>{entry.missing}</p> : <DownloadButton asset={asset} app="desktop" releases={releases} isBig>{entry.big}</DownloadButton>}
      </div>
      {!isMissing && (
        <ol className="download-steps">
          <li><h3>Download</h3><p>{saved}</p></li>
          <li><h3>Install</h3>{entry.install}</li>
          <li><h3>Open AI Leash and pick an agent</h3><p>Each thread has its own: see <a href="/docs/features/threads/#choose-who-answers">Choose who answers</a>.</p></li>
        </ol>
      )}
    </section>
  );
}

// What a phone gets first: its app is no use without a computer's.
function PhoneApp({ platform, releases }) {
  const [entry] = ANDROID.files;
  const isIos = platform === "ios";
  return (
    <section className="download-card" aria-labelledby="download-own">
      <div className="download-get">
        <div className="download-name"><PlatformIcon id="phone" /><h2 id="download-own">{isIos ? "iOS" : ANDROID.name}</h2><div className="section-kicker">COMPANION APP</div></div>
        <p><strong>It needs AI Leash on your computer.</strong> The phone app is a <a href="/docs/features/mobile/">remote for it</a>, and does nothing unless it&apos;s running there.</p>
        {isIos ? (
          <p><strong>iOS: coming soon</strong></p>
        ) : (
          <>
            <DownloadButton asset={assetOf(releases, "android", entry)} app="android" releases={releases} isBig>{entry.big}</DownloadButton>
            {releases.android && <p className="download-details">{versionText(releases, releases.android)}</p>}
          </>
        )}
      </div>
      {!isIos && (
        <ol className="download-steps">
          <li><h3>Install AI Leash on your computer</h3><p>The downloads are below.</p></li>
          <li><h3>Install the phone app</h3>{entry.install}</li>
          <li><h3>Connect them</h3><p>See <a href="/docs/features/mobile/#connecting">Connecting</a>.</p></li>
        </ol>
      )}
    </section>
  );
}

function PlatformCard({ platform, releases }) {
  const { id, name, app = "desktop", note, more, files } = platform;
  const found = files.map((entry) => ({ ...entry, asset: assetOf(releases, app, entry) }));
  const available = found.filter(({ asset, missing }) => asset || !missing);
  const missing = releases.status === "ready" && found.find((f) => !f.asset && f.missing);
  return (
    <section className="download-platform" aria-labelledby={`download-${id}`}>
      <div className="download-name"><PlatformIcon id={id} /><h3 id={`download-${id}`}>{name}</h3></div>
      {note && <p>{note}</p>}
      {available.map(({ file, label, asset }) => (
        <div className="download-file" key={file}>
          <DownloadButton asset={asset} app={app} releases={releases}>{label}</DownloadButton>
        </div>
      ))}
      {missing && <p className="download-more">{missing.missing}</p>}
      {more && <p className="download-more">{more}</p>}
      <details>
        <summary>How to install <span aria-hidden="true">▾</span></summary>
        {/* Both Macs' files install the same way. */}
        {available.filter((f, i) => available.findIndex((o) => o.install === f.install) === i).map(({ file, install }) => (
          <div className="download-how" key={file}>{install}</div>
        ))}
      </details>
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
  const others = isPhone ? DESKTOP : [...DESKTOP.filter((p) => p !== own), ANDROID];
  return (
    <div className="download">
      <section className="hero download-hero">
        <div className="section-kicker">DOWNLOAD <span>↘</span></div>
        <h1>Get AI Leash.<br /><span>Run it next to your agents.</span></h1>
        <p role="status">Free and open source · {isPhone && releases.desktop && "Desktop "}{versionText(releases, releases.desktop)}</p>
      </section>

      {isPhone && <PhoneApp platform={platform} releases={releases} />}
      {own && <OwnPlatform key={own.id} platform={own} releases={releases} />}

      <section className="download-others" aria-labelledby="download-others">
        <h2 id="download-others">{heading}</h2>
        <div className="download-grid">
          {others.map((p) => <PlatformCard key={p.id} platform={p} releases={releases} />)}
        </div>
      </section>

      <section className="download-needs" aria-labelledby="download-needs">
        <div className="section-kicker">WHAT YOU&apos;LL NEED <span>↘</span></div>
        <h2 id="download-needs">Bring an agent. <span>One is enough.</span></h2>
        <div className="download-needs-list">
          {NEEDS.map(({ title, description, href }) => (
            <article className="detail" key={title}><h3><a href={href}>{title}</a></h3><p>{description}</p></article>
          ))}
        </div>
      </section>

      <p className="download-all">All releases: <a href={releasesPageUrl("desktop")}>desktop ↗</a><a href={releasesPageUrl("android")}>Android ↗</a><span aria-hidden="true">·</span><a href="/docs/#building-from-source">Build from source →</a></p>
    </div>
  );
}
