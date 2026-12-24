import { HtmlPreviewPanel } from "@ai-leash/ui/panels";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/tauriApi";
import type { WorkspaceTab } from "../../store";
import { useSaveHtml } from "./useHtmlPreviewActions";

type Loaded = { html: string; error?: undefined } | { error: string };

// Reads a file preview's `.html` from its thread's checkout. `null` while
// loading. A new `reloads` reads it again.
function useFileHtml(
  path: string | undefined,
  threadId: string | null,
  reloads: number,
) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const load = useCallback(() => {
    if (!path) return;
    setLoaded(null);
    api
      .readFileText(threadId, path)
      .then((html) => setLoaded({ html }))
      .catch((e) => setLoaded({ error: String(e) }));
  }, [path, threadId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reloads` re-runs it when the tab is opened again
  useEffect(load, [load, reloads]);
  return { loaded, reload: load };
}

// A full-size HTML preview in a tab of its own: a thread ```html block
// (`tab.html`) or an `.html` file the agent wrote (`tab.path`, re-read on
// Reload), in `HtmlPreviewPanel`.
export default function HtmlPreviewTab({ tab }: { tab: WorkspaceTab }) {
  const isFile = tab.html === undefined && !!tab.path;
  const { loaded, reload } = useFileHtml(
    isFile ? tab.path : undefined,
    tab.threadId ?? null,
    tab.reloads ?? 0,
  );
  const saveHtml = useSaveHtml();
  return (
    <HtmlPreviewPanel
      title={tab.label}
      path={tab.path}
      html={tab.html ?? (loaded && "html" in loaded ? loaded.html : null)}
      error={loaded?.error}
      onReload={isFile ? reload : undefined}
      onSave={(html) => void saveHtml(html, tab.path?.split(/[\\/]/).pop())}
    />
  );
}
