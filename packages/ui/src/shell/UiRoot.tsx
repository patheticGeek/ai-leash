import { LayerProvider } from "@astryxdesign/core/Layer";
import { type DefinedTheme, Theme } from "@astryxdesign/core/theme";
import type { ReactNode } from "react";
import { defaultThemeSlug, themes } from "../astryx-themes";
import { type UiHost, UiHostProvider } from "../host";
import ErrorBoundary from "../primitives/ErrorBoundary";

// What every app puts around everything it renders, once: the `UiHost`
// (outermost, so the root `ErrorBoundary` reports through it), that boundary,
// the leash theme, dark-only (a `display: contents` wrapper, so layout is untouched) and
// the app-wide layer context, whose one ToastViewport `useToast()` toasts land
// in, at the Astryx default bottom-end. A provider a toast's content reads (a
// query client) goes around this. The phone app passes its own `theme`, the same
// look at a phone's sizes.
export function UiRoot({
  host,
  theme = themes[defaultThemeSlug],
  children,
}: {
  host: UiHost;
  theme?: DefinedTheme;
  children: ReactNode;
}) {
  return (
    <UiHostProvider host={host}>
      <ErrorBoundary>
        <Theme theme={theme} mode="dark">
          <LayerProvider>{children}</LayerProvider>
        </Theme>
      </ErrorBoundary>
    </UiHostProvider>
  );
}
