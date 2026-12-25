// First: declares the cascade-layer order every other stylesheet lands in.
import "@ai-leash/ui/app.css";
import { createStaticUiHost } from "@ai-leash/ui/host";
import { phoneTheme } from "@ai-leash/ui/mobile";
import { UiRoot } from "@ai-leash/ui/shell";
import { getIdentifier, getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { importOldPreferences } from "./devicePreferences";
import { createThreadHosts } from "./host/threadHosts";
import {
  createNativeLink,
  isDevBuild,
  openUrl,
  screenRole,
} from "./link/nativeLink";

// Outside the app (`pnpm dev` in a browser) there's only the demo.
const [link, role, version, appId, isDev] = isTauri()
  ? await Promise.all([
      createNativeLink(),
      screenRole(),
      getVersion(),
      getIdentifier(),
      isDevBuild(),
    ])
  : [
      (await import("./link/browserLink")).createBrowserLink(),
      "main" as const,
      "0.2.0",
      "dev.patheticgeek.aileash",
      true,
    ];

importOldPreferences();
const hosts = createThreadHosts(link);

// Android's webview opens no other page by itself.
const host = createStaticUiHost(
  isTauri()
    ? {
        openExternal: (url) => {
          openUrl(url).catch((e) => console.error(`Couldn't open ${url}:`, e));
        },
      }
    : {},
);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <UiRoot host={host} theme={phoneTheme}>
    <App
      link={link}
      hosts={hosts}
      role={role}
      version={version}
      commit={`${__COMMIT_HASH__}${isDev ? " (dev)" : ""}`}
      appId={appId}
      isDevBuild={isDev}
    />
  </UiRoot>,
);
