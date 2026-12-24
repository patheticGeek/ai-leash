// The `host-link` plugin's commands (`HostLinkPlugin.kt`). Its state comes
// whole with every change, so there's nothing to keep in step here. What a
// computer said is in it as it came, which can be more or less than this app
// knows.

import { readRemoteState } from "@ai-leash/core/remote";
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
    state = {
      ...next,
      computers: next.computers.map(readRemoteState),
      adding: next.adding && readRemoteState(next.adding),
    };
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
    connect: (address) => call("connect", { address }),
    connectDemo: () => call("connect_demo"),
    cancelAdding: () => call("cancel_adding"),
    removeComputer: (computerId) => call("remove_computer", { computerId }),
    showComputer: (computerId) => call("show_computer", { computerId }),
    retryNow: () => call("retry_now"),
    startDiscovery: () => call("start_discovery"),
    stopDiscovery: () => call("stop_discovery"),
    send: (computerId, message) =>
      call("send_message", { computerId, message }),
    setTakeover: (computerId, isOn) =>
      call("set_takeover", { computerId, isOn }),
    setTakeoverPaused: (isPaused) => call("set_takeover_paused", { isPaused }),
    cancelTakeoverAsk: () => call("cancel_takeover_ask"),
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

/** Opens a web page in the phone's browser. */
export const openUrl = (url: string) => call("open_url", { url });

/** Which of the app's activities this page is in. */
export const screenRole = () => invoke<"main" | "takeover">("screen_role");

/** Built from source rather than released. */
export const isDevBuild = () => invoke<boolean>("is_dev_build");
