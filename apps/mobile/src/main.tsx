// First: declares the cascade-layer order every other stylesheet lands in.
import "@ai-leash/ui/app.css";
import { createStaticUiHost } from "@ai-leash/ui/host";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { createNativeLink, openUrl, screenRole } from "./link/nativeLink";
import { MobileUiRoot } from "./MobileUiRoot";

// Outside the app (`pnpm dev` in a browser) there's only the demo.
const [link, role, version] = isTauri()
  ? await Promise.all([createNativeLink(), screenRole(), getVersion()])
  : [
      (await import("./link/browserLink")).createBrowserLink(),
      "main" as const,
      "0.2.0",
    ];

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
  <MobileUiRoot link={link} host={host}>
    <App link={link} role={role} version={version} />
  </MobileUiRoot>,
);
