import { createStaticUiHost, type UiHost } from "@ai-leash/ui/host";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { reportReactError } from "../lib/crashReporting";
import { useAppStore } from "../store";

function nameOf(path: string): string {
  return path.split("/").pop() || path;
}

// The desktop app's `UiHost` (`@ai-leash/ui/host`): what ui views get from
// the platform, mounted at the root in `main.tsx` (above the root
// `ErrorBoundary`, whose crash reports go through it). The clipboard and the
// clock are the browser's own, as the static host has them. Links in
// rendered Markdown are routed by `MarkdownLinkProvider` (features/links),
// which refines `openLink` and `openPath` further down, where the active
// checkout and toasts are at hand.
export const desktopUiHost: UiHost = createStaticUiHost({
  openExternal: (url) => {
    openUrl(url).catch((e) => console.error(`Couldn't open ${url}:`, e));
  },
  openPath: (path, line, endLine) => {
    useAppStore
      .getState()
      .openFile(
        path,
        nameOf(path),
        line ? { startLine: line, endLine: endLine ?? line } : undefined,
      )
      .catch((e) => console.error(`Couldn't open ${path}:`, e));
  },
  // Tauri's asset protocol; only the folders its scope allows load.
  assetUrl: (path) => convertFileSrc(path),
  // To the backend crash log, beside a Rust panic's (`crashReporting.ts`).
  reportError: reportReactError,
});
