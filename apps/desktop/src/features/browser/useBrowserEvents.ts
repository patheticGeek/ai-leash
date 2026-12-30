import { createInOrder } from "@ai-leash/core/host";
import { webAddressHost } from "@ai-leash/core/text";
import type { BrowserEvent, BrowserState } from "@ai-leash/core/types";
import { useEffect } from "react";
import {
  receiveBrowserCursor,
  receiveBrowserState,
} from "../../lib/browserPages";
import { api } from "../../lib/tauriApi";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";
import { browserWindowTabs } from "../../store/panelSlice";

// The tab keeps the address of the page it shows, and is named after it. One
// without a site (nothing loaded yet, `about:blank`) leaves the tab as it is.
// An HTML file's keeps where it has been, and has the name of the file shown.
function nameTab({ tabId, url, title, trail }: BrowserState) {
  const { setBrowserTab } = useAppStore.getState();
  if (trail) {
    const name = trail.pages[trail.at]?.path.split("/").pop() || undefined;
    setBrowserTab(tabId, { trail, title: name });
    return;
  }
  const host = webAddressHost(url);
  if (host === "") return;
  setBrowserTab(tabId, { url, title: title || host });
}

function receive(event: BrowserEvent) {
  const store = useAppStore.getState();
  switch (event.type) {
    case "cursor":
      return receiveBrowserCursor(event.tabId, event.cursor);
    case "opened":
      return store.openAgentsBrowserTab(
        event.threadId,
        event.tabId,
        event.path,
      );
    case "closed":
      return store.closeAgentsBrowserTab(event.tabId);
    case "sized":
      return store.setBrowserTab(event.tabId, {
        pageSize: { ...event.size, zoom: null },
      });
    case "state":
      receiveBrowserState(event.state);
      nameTab(event.state);
  }
}

// Tells Rust which Browser tabs there are, whenever that changes.
function followTabs() {
  const inOrder = createInOrder();
  let told = "";
  const tell = () => {
    const tabs = browserWindowTabs(useAppStore.getState());
    const now = JSON.stringify(tabs);
    if (now === told) return;
    told = now;
    inOrder(() => api.browserSetTabs(tabs)).catch(console.error);
  };
  tell();
  return useAppStore.subscribe(tell);
}

// Always on: a page goes on loading (and naming its tab) while it's hidden, and
// any thread's agent may use one.
export function useBrowserEvents() {
  useTauriEvent<BrowserEvent>("browser://event", receive);
  useEffect(followTabs, []);
}
