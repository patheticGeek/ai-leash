import type { ReactNode } from "react";
import { type UiHost, UiHostContext } from "./uiHost";

/** Provides `host` to the views below it. An app mounts one at its root;
 * a nested one replaces it for its subtree (spread `useUiHost()` to change
 * only some ports). */
export function UiHostProvider({
  host,
  children,
}: {
  host: UiHost;
  children: ReactNode;
}) {
  return <UiHostContext value={host}>{children}</UiHostContext>;
}
