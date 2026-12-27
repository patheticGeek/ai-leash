import { webAddressHost } from "@ai-leash/core/text";
import type { BrowserEvent, BrowserState } from "@ai-leash/core/types";
import {
  receiveBrowserCursor,
  receiveBrowserState,
} from "../../lib/browserPages";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";

// The tab keeps the address of the page it shows, and is named after it. One
// without a site (nothing loaded yet, `about:blank`) leaves the tab as it is.
function nameTab({ tabId, url, title }: BrowserState) {
  const host = webAddressHost(url);
  if (host === "") return;
  useAppStore.getState().setBrowserTab(tabId, { url, title: title || host });
}

// Always on: a page goes on loading (and naming its tab) while it's hidden.
export function useBrowserEvents() {
  useTauriEvent<BrowserEvent>("browser://event", (event) => {
    if (event.type === "cursor") {
      receiveBrowserCursor(event.tabId, event.cursor);
      return;
    }
    receiveBrowserState(event.state);
    nameTab(event.state);
  });
}
