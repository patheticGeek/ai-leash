import { webAddressHost } from "@ai-leash/core/text";
import type { BrowserEvent, BrowserState } from "@ai-leash/core/types";
import {
  receiveBrowserClosed,
  receiveBrowserCursor,
  receiveBrowserState,
} from "../../lib/browserPages";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";
import { agentBrowserTabId } from "../../store/panelSlice";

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
    if (event.type === "closed") {
      receiveBrowserClosed(event.tabId);
      return;
    }
    const { state } = event;
    receiveBrowserState(state);
    if (!state.agent) nameTab(state);
    else if (state.url !== "" || state.isLoading) {
      const threadId = state.tabId.slice(agentBrowserTabId("").length);
      useAppStore.getState().followAgentBrowser(threadId);
    }
  });
}
