// The demo without a phone: `pnpm dev` in a browser, and the tests. It plays
// the script `DemoTransport.kt` plays on the phone. There are no
// notifications, and the takeover opens in the page.

import {
  applyHostMessage,
  type ClientMessage,
  EMPTY_REMOTE_STATE,
  type HostMessage,
} from "@ai-leash/core/remote";
import demoHost from "../../src-tauri/plugins/host-link/android/src/main/assets/demo-host.json";
import { pickFiles } from "../pickFiles";
import { createDemoRpc } from "./demoRpc";
import type { ComputerLink, DemoEvent, HostLink, LinkState } from "./hostLink";

type ScriptEvent = keyof typeof demoHost;

/** As `DemoTransport.kt`'s. */
const ANSWERED_DELAY_MS = 5000;

const DEMO: ComputerLink = {
  ...EMPTY_REMOTE_STATE,
  id: "demo",
  hostId: null,
  address: "",
  isDemo: true,
  name: "the demo",
  phase: "connecting",
  isEncrypted: false,
  detail: null,
  outdated: null,
  retryAt: null,
  features: null,
  protocols: null,
  isTakeoverOn: false,
};

const NONE: LinkState = {
  computers: [],
  currentId: null,
  adding: null,
  isTakeoverPaused: false,
  isTakeoverAsked: false,
  found: [],
  access: {
    notifications: true,
    localNetwork: true,
    lockScreen: true,
    overOtherApps: true,
    background: true,
  },
};

export function createBrowserLink(): HostLink {
  // As the script has it, and as the user made it since.
  let state = NONE;
  let shown = NONE;
  let asked = 0;
  // Goes up on every connection: a closed one's timers do nothing.
  let attempt = 0;
  const listeners = new Set<() => void>();
  const messageListeners = new Set<Parameters<HostLink["onMessage"]>[0]>();
  const demoRpc = createDemoRpc(
    (message) => {
      for (const listener of messageListeners) listener(DEMO.id, message);
    },
    () => set({}),
  );

  function set(changes: Partial<LinkState>) {
    state = { ...state, ...changes };
    shown = { ...state, computers: state.computers.map(demoRpc.shown) };
    for (const listener of listeners) listener();
    demoRpc.update(demo());
  }

  // There's no other computer.
  const demo = () => state.computers[0];
  const setDemo = (changes: Partial<ComputerLink>) =>
    set({ computers: [{ ...(demo() ?? DEMO), ...changes }] });

  function after(ms: number, run: () => void) {
    const current = attempt;
    setTimeout(() => {
      if (current === attempt) run();
    }, ms);
  }

  function receive(message: HostMessage) {
    if (message.type === "welcome") {
      setDemo({
        ...applyHostMessage(demo(), message),
        phase: "connected",
        name: message.host.name,
        detail: null,
        features: message.features ?? null,
        protocols: { phone: message.protocol, computer: message.protocol },
      });
      return;
    }
    setDemo(applyHostMessage(demo(), message));
    if (message.type !== "prompt" || state.isTakeoverPaused) return;
    if (demo().isTakeoverOn) openTakeover();
  }

  function play(event: ScriptEvent) {
    // The JSON module's strings are only `string`; App.test.tsx plays
    // every event.
    const messages = structuredClone(demoHost[event]) as HostMessage[];
    const now = Math.floor(Date.now() / 1000);
    for (const message of messages) {
      if (message.type === "prompt") {
        message.prompt.request.id += `-${asked++}`;
      }
      const threads =
        message.type === "snapshot"
          ? message.threads
          : message.type === "thread"
            ? [message.thread]
            : [];
      // The script's times are seconds from now.
      if (message.type === "snapshot") {
        for (const project of message.projects) project.lastOpenedAt += now;
      }
      for (const thread of threads) {
        thread.updatedAt += now;
        if (thread.lastReplyAt !== null) thread.lastReplyAt += now;
        if (thread.runningSince !== null) thread.runningSince += now;
      }
      if (
        message.type === "turn_finished" &&
        message.outcome === "rate_limited"
      ) {
        if (message.resetsAt !== undefined) message.resetsAt += now;
      }
      receive(message);
    }
  }

  function open() {
    attempt++;
    setDemo({ phase: "connecting" });
    after(0, () => play("hello"));
  }

  async function openTakeover() {
    window.location.hash = "takeover";
  }

  return {
    getState: () => shown,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect: async (address) => {
      set({
        adding: {
          ...DEMO,
          id: "browser",
          address,
          isDemo: false,
          name: address,
          phase: "refused",
          detail: "Only the demo works in a browser",
        },
      });
    },
    connectDemo: async () => {
      set({ adding: null, currentId: DEMO.id });
      open();
    },
    cancelAdding: async () => set({ adding: null }),
    removeComputer: async () => {
      attempt++;
      set(NONE);
    },
    showComputer: async () => {},
    retryNow: async () => {
      if (demo()?.phase === "retrying") open();
    },
    // A browser can't look around the network.
    startDiscovery: async () => {},
    stopDiscovery: async () => {},
    send: async (_computerId, message: ClientMessage) => {
      if (demoRpc.hear(demo(), message)) return;
      if (demo()?.phase !== "connected") throw new Error("Not connected");
      if (
        message.type !== "answer_permission" &&
        message.type !== "answer_elicitation"
      ) {
        return;
      }
      receive({ type: "prompt_resolved", requestId: message.requestId });
      after(ANSWERED_DELAY_MS, () =>
        play(
          message.type === "answer_permission"
            ? "permission_answered"
            : "question_answered",
        ),
      );
    },
    onMessage: (listener) => {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    setTakeover: async (_computerId, isTakeoverOn) => {
      setDemo({ isTakeoverOn });
      if (isTakeoverOn) set({ isTakeoverPaused: false });
    },
    setTakeoverPaused: async (isTakeoverPaused) => set({ isTakeoverPaused }),
    // Nothing to ask a browser for.
    cancelTakeoverAsk: async () => {},
    requestAccess: async () => {},
    openSystemSetting: async () => {},
    // One that's there already stands in for it.
    takePhoto: async () =>
      (await pickFiles({ accept: "image/*", isMultiple: false }))[0] ?? null,
    openTakeover,
    closeTakeover: async () => {
      if (window.location.hash === "#takeover") window.history.back();
    },
    runDemoEvent: async (event: DemoEvent, delayMs) => {
      after(delayMs, () => {
        if (event !== "drop") {
          play(event);
          return;
        }
        attempt++;
        setDemo({
          phase: "retrying",
          detail: "The demo dropped the connection",
        });
        after(1000, open);
      });
    },
  };
}
