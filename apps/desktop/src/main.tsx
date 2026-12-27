// First: declares the cascade-layer order every other stylesheet lands in.
import "./index.css";
import { preloadCodeLanguages } from "@ai-leash/ui/primitives";
import { UiRoot } from "@ai-leash/ui/shell";
import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";
import { desktopUiHost } from "./app/uiHost";
import { bootAgentSettings } from "./data/agentSettings";
import { bootAgents } from "./data/agents";
import { bootPreferences } from "./data/preferences";
import { bootProjects } from "./data/projects";
import { importOldReviewComments } from "./data/review";
import { bootThreads } from "./data/threads";
import { installCrashReporting } from "./lib/crashReporting";
import { installFontPreferences } from "./lib/fontPreferences";
import { queryClient } from "./lib/queryClient";
import { saveReturnedDrafts } from "./lib/threadDraft";

installCrashReporting();
window.addEventListener("pagehide", saveReturnedDrafts);

// Preferences live in Rust; load them first so the first paint already has the
// saved fonts and toggles.
// Same for the agents, the projects and the threads, so the thread bar and the
// nav panel never render without them.
await Promise.all([
  bootPreferences(),
  bootAgentSettings(),
  bootAgents(),
  bootProjects(),
  bootThreads(),
]);
// What can't be handed over is tried again next time.
importOldReviewComments().catch(console.error);
installFontPreferences();
// Thread's common code languages, so its first code blocks are highlighted
// (@ai-leash/ui's `codeHighlight.ts`).
preloadCodeLanguages();

// StrictMode is opt-in (`VITE_STRICT_MODE=1 pnpm tauri dev`): its double
// render and double effects doubled every `listen()` and effect-driven IPC
// call in dev (67 -> 133 listeners on startup) and made switching threads ~35%
// slower (#86). Turn it on when hunting effect-cleanup bugs.
const Strict =
  import.meta.env.VITE_STRICT_MODE === "1" ? React.StrictMode : React.Fragment;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <Strict>
    {/* Around `UiRoot`, whose layer context draws the toasts: one may read a
        query. */}
    <QueryClientProvider client={queryClient}>
      <UiRoot host={desktopUiHost}>
        <App />
        {/* Renders null whenever NODE_ENV !== "development" (the package's
            own internal check), so this doesn't need an env guard here. */}
        <ReactQueryDevtools initialIsOpen={false} />
      </UiRoot>
    </QueryClientProvider>
  </Strict>,
);
