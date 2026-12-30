import { routeLink } from "@ai-leash/core/workspace";
import { useUiHost } from "@ai-leash/ui/host";
import { useToast } from "@ai-leash/ui/primitives";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { useAppStore } from "../../store";

/** Opens the file typed in a browser tab's address, by the same rules as a
 * link to it (`MarkdownLinkProvider`), except that an `.html` file is always a
 * page: it's a browser that was asked for it. Another file goes to the editor,
 * and one outside the project opens only after asking. */
export function useOpenFileAddress(): (fileUrl: string) => void {
  const { openLink } = useUiHost();
  const checkoutPath = useActiveCheckout()?.path ?? null;
  const openPreviewTab = useAppStore((s) => s.openPreviewTab);
  const showToast = useToast();
  return (fileUrl) => {
    const route = checkoutPath
      ? routeLink(fileUrl, { base: checkoutPath, root: checkoutPath })
      : null;
    if (route?.kind === "preview") {
      openPreviewTab({ path: route.path });
      return;
    }
    if (openLink(fileUrl, null)) return;
    showToast({ type: "error", body: "This file can't open here." });
  };
}
