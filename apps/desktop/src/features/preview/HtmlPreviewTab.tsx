import { webAddressHost } from "@ai-leash/core/text";
import { useUiHost } from "@ai-leash/ui/host";
import { HtmlFilePanel, HtmlPreviewPanel } from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useState } from "react";
import { useBrowserSupported } from "../../data/browser";
import { resolvePath } from "../../lib/markdownLinks";
import { api } from "../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { useAppStore, type WorkspaceTab } from "../../store";
import { useOpenFileAddress } from "../browser/useOpenFileAddress";
import { tabFilePath } from "../tabs/tabFilePath";
import { useSaveHtml } from "./useHtmlPreviewActions";

type Loaded = { html: string; error?: undefined } | { error: string };

// Reads a file preview's `.html` from its thread's checkout. `null` while
// loading. A new `reloads` reads it again.
function useFileHtml(path: string, threadId: string | null, reloads: number) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const load = useCallback(() => {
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

// HTML in a tab of its own: a thread's ```html block (`tab.html`), or an
// `.html` file (`tab.path`, read again on Reload) in a browser tab's frame.
export default function HtmlPreviewTab({ tab }: { tab: WorkspaceTab }) {
  const saveHtml = useSaveHtml();
  if (tab.html !== undefined) {
    return (
      <HtmlPreviewPanel
        title={tab.label}
        html={tab.html}
        onSave={(html) => void saveHtml(html)}
      />
    );
  }
  return tab.path ? <HtmlFile tab={tab} path={tab.path} /> : null;
}

function HtmlFile({ tab, path }: { tab: WorkspaceTab; path: string }) {
  const { loaded, reload } = useFileHtml(
    path,
    tab.threadId ?? null,
    tab.reloads ?? 0,
  );
  const checkoutPath = useActiveCheckoutPath();
  const hasBrowser = useBrowserSupported();
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const openFileAddress = useOpenFileAddress();
  const { openExternal, openPath } = useUiHost();
  const showToast = useToast();
  // A tool call's Preview opens the path the agent wrote, which can be
  // relative to the checkout.
  const fullPath = checkoutPath ? resolvePath(checkoutPath, path) : path;

  // A website is a page of its own, in a tab beside this one: the file stays.
  function go(url: string) {
    if (hasBrowser)
      openPanelTab("browser", { url, label: webAddressHost(url) });
    else openExternal(url);
  }

  return (
    <HtmlFilePanel
      title={tab.label}
      path={fullPath}
      shownPath={tabFilePath(tab, checkoutPath) ?? path}
      html={loaded && "html" in loaded ? loaded.html : null}
      error={loaded?.error}
      onReload={reload}
      onViewSource={() => openPath(fullPath)}
      onGo={go}
      onOpenFile={openFileAddress}
      onOpenExternal={() =>
        void api
          .openPathExternally(fullPath)
          .catch((e) => showToast({ type: "error", body: String(e) }))
      }
    />
  );
}
