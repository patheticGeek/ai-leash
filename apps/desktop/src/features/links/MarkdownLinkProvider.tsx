import { useToast } from "@astryxdesign/core/Toast";
import type { ReactNode } from "react";
import { routeLink } from "../../lib/markdownLinks";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { useAppStore } from "../../store";
import { LinkOpenerContext } from "../../ui/markdownContexts";

function nameOf(path: string): string {
  return path.split("/").pop() || path;
}

// Opens the local files rendered Markdown links to, app-wide: routed by
// `routeLink` against the chat's checkout (or the `LinkBaseContext` folder),
// a file opens in the side panel like the file tree's, an `.html` file in
// the preview tab. A file outside the checkout, or one that can't be read,
// isn't opened; a quiet toast says so. External links aren't handled, so
// they open as before. Its own component, so the checkout it follows only
// re-renders this, not the shell (`children` keep their elements).
export function MarkdownLinkProvider({ children }: { children: ReactNode }) {
  const checkoutPath = useActiveCheckoutPath();
  const sessionId = useAppStore((s) => s.activeSessionId);
  const openFile = useAppStore((s) => s.openFile);
  const openPreviewTab = useAppStore((s) => s.openPreviewTab);
  const showToast = useToast();

  const open = (href: string, base: string | null): boolean => {
    if (!checkoutPath) return false;
    const route = routeLink(href, {
      base: base ?? checkoutPath,
      root: checkoutPath,
    });
    switch (route.kind) {
      case "external":
        return false;
      case "outside":
        showToast({
          body: `Not opened: ${route.path} is outside this chat's checkout`,
        });
        return true;
      case "preview":
        openPreviewTab({ path: route.path, sessionId });
        return true;
      case "file":
        openFile(route.path, nameOf(route.path), route.lines).catch((e) =>
          showToast({ body: `Couldn't open ${route.path}: ${String(e)}` }),
        );
        return true;
    }
  };

  return (
    <LinkOpenerContext.Provider value={open}>
      {children}
    </LinkOpenerContext.Provider>
  );
}
