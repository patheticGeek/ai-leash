// The `host-link` plugin's commands (`HostLinkPlugin.kt`). Its state comes
// whole with every change, so there's nothing to keep in step here. What a
// computer said is in it as it came, which can be more or less than this app
// knows. Only the host API's messages come one by one (`onMessage`).

import { readRemoteState } from "@ai-leash/core/remote";
import type { FromHost } from "@ai-leash/core/types";
import {
  addPluginListener,
  invoke,
  type PluginListener,
} from "@tauri-apps/api/core";
import type { HostLink, LinkState } from "./hostLink";

const call = (command: string, args?: Record<string, unknown>) =>
  invoke<void>(`plugin:host-link|${command}`, args);

/** What one call reads of a photo. */
const PHOTO_PIECE_BYTES = 512 * 1024;

/** What came of `take_photo`; empty: the user took none. */
interface TakenPhoto {
  name?: string;
  size?: number;
}

async function takePhoto() {
  const { name, size } = await invoke<TakenPhoto>(
    "plugin:host-link|take_photo",
  );
  if (name === undefined || size === undefined) return null;
  try {
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    for (let start = 0; start < size; start += PHOTO_PIECE_BYTES) {
      const end = Math.min(start + PHOTO_PIECE_BYTES, size);
      const { data } = await invoke<{ data: string }>(
        "plugin:host-link|read_photo",
        { name, start, end },
      );
      pieces.push(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    }
    return new File(pieces, name, { type: "image/jpeg" });
  } finally {
    // The page has it now. What's left goes when the app starts again.
    call("discard_photo", { name }).catch(() => {});
  }
}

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
  const onMessage = new Set<Parameters<HostLink["onMessage"]>[0]>();
  const hearing: Promise<PluginListener> = addPluginListener(
    "host-link",
    "message",
    ({ computerId, text }: { computerId: string; text: string }) => {
      const message: FromHost = JSON.parse(text);
      for (const listener of onMessage) listener(computerId, message);
    },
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
    threadOpened: () => call("thread_opened"),
    readKept: async (computerId, name) => {
      const { text } = await invoke<{ text?: string }>(
        "plugin:host-link|read_kept",
        { computerId, name },
      );
      return text ?? null;
    },
    writeKept: (computerId, name, text) =>
      call("write_kept", { computerId, name, text }),
    removeComputer: (computerId) => call("remove_computer", { computerId }),
    showComputer: (computerId) => call("show_computer", { computerId }),
    retryNow: () => call("retry_now"),
    startDiscovery: () => call("start_discovery"),
    stopDiscovery: () => call("stop_discovery"),
    send: (computerId, message) =>
      call("send_message", { computerId, message }),
    onMessage: (listener) => {
      onMessage.add(listener);
      return () => onMessage.delete(listener);
    },
    setTakeover: (computerId, isOn) =>
      call("set_takeover", { computerId, isOn }),
    setTakeoverPaused: (isPaused) => call("set_takeover_paused", { isPaused }),
    cancelTakeoverAsk: () => call("cancel_takeover_ask"),
    requestAccess: () => call("request_access"),
    openSystemSetting: (key) => call("open_system_setting", { key }),
    takePhoto,
    openTakeover: () => call("open_takeover"),
    closeTakeover: async () => {
      // This page goes away with its activity; the plugin stays.
      for (const listener of await Promise.all([listening, hearing])) {
        await listener.unregister();
      }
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
