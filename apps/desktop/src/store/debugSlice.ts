import type { StateCreator } from "zustand";
import type { AppStore } from "./index";

export interface AcpDebugEvent {
  id: number;
  /** AI Leash's own conversation id — the ACP protocol's own session id
   * (assigned by the agent, distinct from this) shows up inside individual
   * events' payloads instead, see `latestAcpSessionId` in
   * `DebugEventsPanel.tsx`. */
  sessionId: string;
  direction: "received" | "sent";
  event: string;
  payload: unknown;
  receivedAt: number;
}

// Capped so leaving debug mode on for a long-running session doesn't grow
// this without bound — old events roll off the front once the cap is hit.
const MAX_DEBUG_EVENTS = 2000;

let nextDebugEventId = 0;

// The captured events, oldest first, in a fixed-size ring: adding one is a
// single slot write, not a copy of the whole (up to 2,000-item) array per
// event as an immutable array in the store was. The store only carries a
// version that bumps per change (`debugEventsVersion`); readers turn that
// into an array with `debugEventsSnapshot` or scan it with `at`.
class DebugEventRing {
  private slots: (AcpDebugEvent | undefined)[] = new Array(MAX_DEBUG_EVENTS);
  private head = 0; // where the oldest event is
  length = 0;

  push(event: AcpDebugEvent) {
    const tail = (this.head + this.length) % MAX_DEBUG_EVENTS;
    this.slots[tail] = event;
    if (this.length < MAX_DEBUG_EVENTS) this.length++;
    else this.head = (this.head + 1) % MAX_DEBUG_EVENTS;
  }

  clear() {
    this.slots = new Array(MAX_DEBUG_EVENTS);
    this.head = 0;
    this.length = 0;
  }

  /** The `i`th oldest event (negative counts from the newest, like `Array.at`). */
  at(i: number): AcpDebugEvent | undefined {
    const n = i < 0 ? this.length + i : i;
    if (n < 0 || n >= this.length) return undefined;
    return this.slots[(this.head + n) % MAX_DEBUG_EVENTS];
  }

  toArray(): AcpDebugEvent[] {
    return Array.from(
      { length: this.length },
      (_, n) => this.at(n) as AcpDebugEvent,
    );
  }
}

export const debugEventLog = new DebugEventRing();

let snapshot: { version: number; events: AcpDebugEvent[] } = {
  version: 0,
  events: [],
};

/** The captured events as an array, built once per `debugEventsVersion`. */
export function debugEventsSnapshot(version: number): AcpDebugEvent[] {
  if (snapshot.version !== version) {
    snapshot = { version, events: debugEventLog.toArray() };
  }
  return snapshot.events;
}

export interface DebugSlice {
  // Only the devtools icon vs. panel visibility — independent of whether
  // events are being captured, so closing the panel never drops anything
  // (per the ask: open/close shouldn't lose events, only turning debug
  // mode off entirely does — see `resetDebugState`, called by
  // `useDebugEventCapture` when the preference turns off).
  debugPanelOpen: boolean;
  /** Bumps whenever `debugEventLog` changes. */
  debugEventsVersion: number;
  setDebugPanelOpen: (open: boolean) => void;
  addDebugEvent: (event: Omit<AcpDebugEvent, "id" | "receivedAt">) => void;
  clearDebugEvents: () => void;
  resetDebugState: () => void;
}

export const debugSlice: StateCreator<AppStore, [], [], DebugSlice> = (
  set,
) => ({
  debugPanelOpen: false,
  debugEventsVersion: 0,

  setDebugPanelOpen: (open) => set({ debugPanelOpen: open }),
  addDebugEvent: (event) => {
    debugEventLog.push({
      ...event,
      id: nextDebugEventId++,
      receivedAt: Date.now(),
    });
    set((s) => ({ debugEventsVersion: s.debugEventsVersion + 1 }));
  },
  clearDebugEvents: () => {
    debugEventLog.clear();
    set((s) => ({ debugEventsVersion: s.debugEventsVersion + 1 }));
  },
  resetDebugState: () => {
    debugEventLog.clear();
    set((s) => ({
      debugPanelOpen: false,
      debugEventsVersion: s.debugEventsVersion + 1,
    }));
  },
});
