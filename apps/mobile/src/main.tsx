// First: declares the cascade-layer order every other stylesheet lands in.
import "@ai-leash/ui/app.css";
import { createStaticUiHost } from "@ai-leash/ui/host";
import { UiRoot } from "@ai-leash/ui/shell";
import { isTauri } from "@tauri-apps/api/core";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { createNativeLink, screenRole } from "./link/nativeLink";

// Outside the app (`pnpm dev` in a browser) there's only the demo.
const [link, role] = isTauri()
  ? await Promise.all([createNativeLink(), screenRole()])
  : [(await import("./link/browserLink")).createBrowserLink(), "main" as const];

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <UiRoot host={createStaticUiHost()}>
    <App link={link} role={role} />
  </UiRoot>,
);
