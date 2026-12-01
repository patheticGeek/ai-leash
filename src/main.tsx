// First: declares the cascade-layer order every other stylesheet lands in.
import "./index.css";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { Theme } from "@astryxdesign/core/theme";
import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import React, { useSyncExternalStore } from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";
import { defaultThemeSlug, themes } from "./astryx-themes";
import { bootBackends } from "./data/backends";
import { bootPreferences } from "./data/preferences";
import {
  bootCharacter,
  characterMode,
  getCharacterId,
  subscribeCharacter,
} from "./lib/character";
import { installCrashReporting } from "./lib/crashReporting";
import { installFontPreferences } from "./lib/fontPreferences";
import { queryClient } from "./lib/queryClient";
import ErrorBoundary from "./ui/ErrorBoundary";

installCrashReporting();

// Preferences live in Rust; load them first so the first paint already has the
// saved fonts and toggles.
// Same for the backend registry, so the chat bar never renders without it.
await Promise.all([bootPreferences(), bootBackends(), bootCharacter()]);
installFontPreferences();

// The colour scheme follows the picked character (Hello Kitty is light).
function ThemedApp({ children }: { children: React.ReactNode }) {
  const mode = useSyncExternalStore(subscribeCharacter, () =>
    characterMode(getCharacterId()),
  );
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      {children}
    </Theme>
  );
}

// StrictMode is opt-in (`VITE_STRICT_MODE=1 npm run tauri dev`): its double
// render and double effects doubled every `listen()` and effect-driven IPC
// call in dev (67 -> 133 listeners on startup) and made switching chats ~35%
// slower (#86). Turn it on when hunting effect-cleanup bugs.
const Strict =
  import.meta.env.VITE_STRICT_MODE === "1" ? React.StrictMode : React.Fragment;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <Strict>
    <ErrorBoundary>
      {/* Renders a `display: contents` wrapper, so layout is untouched. */}
      <ThemedApp>
        <QueryClientProvider client={queryClient}>
          {/* The app-wide layer context: `useToast()` toasts land in its one
              ToastViewport, at the Astryx default bottom-end. */}
          <LayerProvider>
            <App />
          </LayerProvider>
          {/* Renders null whenever NODE_ENV !== "development" (the package's
              own internal check), so this doesn't need an env guard here. */}
          <ReactQueryDevtools initialIsOpen={false} />
        </QueryClientProvider>
      </ThemedApp>
    </ErrorBoundary>
  </Strict>,
);
