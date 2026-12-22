import { useEffect, useRef, useState } from "react";
import { useUiHost } from "../host/uiHost";

const COPIED_MS = 1200;

// Copies text to the clipboard and reports it as "copied" for a moment
// afterwards, for a Copy button to flip to a check. Pass a `key` to `copy`
// when one hook serves many buttons (e.g. one per transcript row) —
// `copiedKey` says which was pressed last; without one, `copied` is enough.
// The copying itself is the host's (`copyText`).
export function useCopyToClipboard<K = true>() {
  const { copyText } = useUiHost();
  const [copiedKey, setCopiedKey] = useState<K | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Don't fire the reset into an unmounted component.
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(text: string, key: K = true as K) {
    await copyText(text);
    setCopiedKey(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopiedKey(null), COPIED_MS);
  }

  return { copy, copied: copiedKey !== null, copiedKey };
}
