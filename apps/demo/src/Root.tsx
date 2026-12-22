// The demo's root: `UiRoot` (host, ErrorBoundary, theme, toasts) around the
// app, on a static host whose clock is the scenario's.

import { createStaticUiHost } from "@ai-leash/ui/host";
import { UiRoot } from "@ai-leash/ui/shell";
import { useState } from "react";
import App from "./App";
import type { Director } from "./playback/director";

export function Root({
  director,
  isEmbed,
}: {
  director: Director;
  isEmbed: boolean;
}) {
  // Every "running for" and countdown reads the scenario's clock.
  const [host] = useState(() =>
    createStaticUiHost({
      now: director.now,
      // Attachments would be files of this page's own.
      assetUrl: (path) => `./${path.replace(/^\/+/, "")}`,
    }),
  );
  return (
    <UiRoot host={host}>
      <App director={director} isEmbed={isEmbed} />
    </UiRoot>
  );
}
