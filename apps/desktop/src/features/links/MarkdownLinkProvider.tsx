import { type UiHost, UiHostProvider, useUiHost } from "@ai-leash/ui/host";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Stack";
import { useToast } from "@astryxdesign/core/Toast";
import type { ReactNode } from "react";
import { routeLink } from "../../lib/markdownLinks";
import { api } from "../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { useAppStore } from "../../store";

function nameOf(path: string): string {
  return path.split("/").pop() || path;
}

// Opens the local files rendered Markdown links to, app-wide, as the
// `UiHost`'s `openLink` (and `openPath`, so a failed open says so in a toast
// here too), over the root host from `main.tsx`: routed by
// `routeLink` against the thread's checkout (or the `LinkBaseContext` folder),
// a file opens in the side panel like the file tree's, an `.html` file in
// the preview tab. A file outside the checkout opens in the OS's default
// app after an Open/Cancel toast; one that can't be read isn't opened, and a
// quiet toast says so. External links aren't handled, so
// they open as before. Its own component, so the checkout it follows only
// re-renders this, not the shell (`children` keep their elements).
export function MarkdownLinkProvider({ children }: { children: ReactNode }) {
  const host = useUiHost();
  const checkoutPath = useActiveCheckoutPath();
  const threadId = useAppStore((s) => s.activeThreadId);
  const openFile = useAppStore((s) => s.openFile);
  const openPreviewTab = useAppStore((s) => s.openPreviewTab);
  const showToast = useToast();

  // A file outside the checkout isn't read into the app; it can open in the
  // OS's default app, once the user says so in a toast naming it, which
  // stays up until they pick.
  const confirmExternal = (path: string) => {
    const dismiss = showToast({
      uniqueID: "markdown-link-external",
      isAutoHide: false,
      body: `This file is outside the thread's checkout and will open in another app: ${path}`,
      endContent: (
        <HStack gap={1}>
          <Button
            variant="primary"
            size="sm"
            label="Open"
            onClick={() => {
              dismiss();
              api
                .openPathExternally(path)
                .catch((e) =>
                  showToast({ body: `Couldn't open ${path}: ${String(e)}` }),
                );
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            label="Cancel"
            onClick={() => dismiss()}
          />
        </HStack>
      ),
    });
  };

  const openPath = (
    path: string,
    lines?: { startLine: number; endLine: number },
  ) => {
    openFile(path, nameOf(path), lines).catch((e) =>
      showToast({ body: `Couldn't open ${path}: ${String(e)}` }),
    );
  };

  const openLink = (href: string, base: string | null): boolean => {
    if (!checkoutPath) return false;
    const route = routeLink(href, {
      base: base ?? checkoutPath,
      root: checkoutPath,
    });
    switch (route.kind) {
      case "external":
        return false;
      case "outside":
        confirmExternal(route.path);
        return true;
      case "preview":
        openPreviewTab({ path: route.path, threadId });
        return true;
      case "file":
        openPath(route.path, route.lines);
        return true;
    }
  };

  const linkHost: UiHost = {
    ...host,
    openLink,
    openPath: (path, line, endLine) =>
      openPath(
        path,
        line ? { startLine: line, endLine: endLine ?? line } : undefined,
      ),
  };

  return <UiHostProvider host={linkHost}>{children}</UiHostProvider>;
}
