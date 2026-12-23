// The `host-link` plugin's commands (`HostLinkPlugin.kt`). Its state comes
// whole with every change, so there's nothing to keep in step here.

import {
  addPluginListener,
  invoke,
  type PluginListener,
} from "@tauri-apps/api/core";
import type { HostLink, LinkState } from "./hostLink";

const call = (command: string, args?: Record<string, unknown>) =>
  invoke<void>(`plugin:host-link|${command}`, args);

export function createNativeLink(): HostLink {
  let state: LinkState | null = null;
  const listeners = new Set<() => void>();
  const setState = (next: LinkState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const listening: Promise<PluginListener> = addPluginListener(
    "host-link",
    "state",
    setState,
  );
  // Asked for once listening, so no change falls in between.
  listening
    .then(() => invoke<LinkState>("plugin:host-link|get_state"))
    .then(setState);

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect: (address, pairingCode) =>
      call("connect", { address, pairingCode }),
    connectDemo: () => call("connect_demo"),
    disconnect: () => call("disconnect"),
    retryNow: () => call("retry_now"),
    startDiscovery: () => call("start_discovery"),
    stopDiscovery: () => call("stop_discovery"),
    send: (message) => call("send_message", { message }),
    setTakeover: (isOn) => call("set_takeover", { isOn }),
    requestAccess: () => call("request_access"),
    openSystemSetting: (key) => call("open_system_setting", { key }),
    openTakeover: () => call("open_takeover"),
    closeTakeover: async () => {
      // This page goes away with its activity; the plugin stays.
      await (await listening).unregister();
      await call("close_takeover");
    },
    runDemoEvent: (event, delayMs) =>
      call("run_demo_event", { event, delayMs }),
  };
}

/** Which of the app's activities this page is in. */
export const screenRole = () => invoke<"main" | "takeover">("screen_role");
