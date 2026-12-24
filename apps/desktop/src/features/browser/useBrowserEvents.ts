import { webAddressHost } from "@ai-leash/core/text";
import type { BrowserShortcut, BrowserState } from "@ai-leash/core/types";
import { receiveBrowserState } from "../../lib/browserPages";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";

// The tab keeps the address of the page it shows, and is named after it. One
// without a site (nothing loaded yet, `about:blank`) leaves the tab as it is.
function nameTab({ tabId, url, title }: BrowserState) {
  const host = webAddressHost(url);
  if (host === "") return;
  useAppStore.getState().setBrowserTab(tabId, { url, title: title || host });
}

// An app shortcut pressed while a page had the keyboard, as if pressed in the
// app. On the body, not `window`: the shortcuts listen on `document`, which an
// event sent to `window` never passes.
function pressShortcut({ key, code, ctrl, shift, alt, meta }: BrowserShortcut) {
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code,
      ctrlKey: ctrl,
      shiftKey: shift,
      altKey: alt,
      metaKey: meta,
      bubbles: true,
      cancelable: true,
    }),
  );
}

// Always on: a page goes on loading (and naming its tab) while it's hidden.
export function useBrowserEvents() {
  useTauriEvent<BrowserState>("browser://state", (state) => {
    receiveBrowserState(state);
    nameTab(state);
  });
  useTauriEvent<BrowserShortcut>("browser://shortcut", pressShortcut);
}
