import { useUiHost } from "@ai-leash/ui/host";
import { useToast } from "@ai-leash/ui/primitives";

/** Opens the file typed in a browser tab's address, by the same rules as a
 * link to it (`MarkdownLinkProvider`): an `.html` file in a browser tab,
 * another in the editor, and one outside the project only after asking. */
export function useOpenFileAddress(): (fileUrl: string) => void {
  const { openLink } = useUiHost();
  const showToast = useToast();
  return (fileUrl) => {
    if (openLink(fileUrl, null)) return;
    showToast({ type: "error", body: "This file can't open here." });
  };
}
