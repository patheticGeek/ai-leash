import { fileOfLink } from "@ai-leash/core/workspace";
import { type UiHost, UiHostProvider, useUiHost } from "@ai-leash/ui/host";
import type { ReactNode } from "react";
import { type CheckoutOf, openScreen } from "./useScreen";

/** Opens the files that are mentioned and linked to below it, on their own
 * screen. `of`: the checkout they're in; null leaves links as they are. */
export function FileLinks({
  of,
  children,
}: {
  of: CheckoutOf | null;
  children: ReactNode;
}) {
  const host = useUiHost();
  if (!of) return children;
  const open = (path: string, startLine?: number, endLine = startLine) => {
    const lines =
      startLine && endLine ? { lines: { startLine, endLine } } : undefined;
    openScreen({ fileOf: of, path, ...lines });
  };
  const withFiles: UiHost = {
    ...host,
    openPath: open,
    openLink: (href, base) => {
      const file = fileOfLink(href, base ?? "");
      if (!file) return host.openLink(href, base);
      open(file.path, file.lines?.startLine, file.lines?.endLine);
      return true;
    },
  };
  return <UiHostProvider host={withFiles}>{children}</UiHostProvider>;
}
