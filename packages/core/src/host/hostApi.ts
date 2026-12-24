// What an app asks of the AI Leash that runs the threads, whichever way it
// reaches it: the desktop app calls its own backend (`apps/desktop`'s
// `lib/hostApi.ts`, over Tauri), the phone a computer on the network
// (`apps/mobile`'s `host/remoteHost.ts`, over its connection). Code both apps
// use (`@ai-leash/client`) takes a `HostApi` and knows neither.
//
// Types only. It has what the phone can use so far, and grows with it: one
// group per group of the phone's methods (`threads`, then `compose`, `board`,
// `review`, …). What only a desktop has (windows, fonts, updates) never goes
// in here.

import type { ThreadEvent, ThreadEventType } from "../transcript/index.ts";
import type {
  ContextUsagePayload,
  PersistedMessage,
  ProjectSummary,
  RateLimitResume,
  ThreadSummary,
} from "../types/index.ts";

export interface HostApi {
  threads: ThreadsApi;
}

/** Reading threads. Every call rejects when the host can't be reached. */
export interface ThreadsApi {
  /** Every top-level thread, of every project. */
  list: () => Promise<ThreadSummary[]>;
  listProjects: () => Promise<ProjectSummary[]>;
  /** One thread's row, also one `list` leaves out (a side thread); null once
   * it's gone. */
  get: (threadId: string) => Promise<ThreadSummary | null>;
  /** The saved transcript, a sub-agent's too: all of it, or its last page from
   * a host that gives one at a time. `before` is an earlier page's, for the
   * page before that. While a turn runs it can be behind the events: a message
   * is saved once it's whole. */
  loadHistory: (threadId: string, before?: number) => Promise<HistoryPage>;
  /** The latest there was; null until a turn has reported one. */
  getContextUsage: (threadId: string) => Promise<ContextUsagePayload | null>;
  /** The usage limit it waits on, if any. */
  getRateLimitResume: (threadId: string) => Promise<RateLimitResume | null>;
  /** Its events from now on, a sub-agent's too, in order. */
  subscribe: (threadId: string, listener: ThreadListener) => HostSubscription;
}

export interface HistoryPage {
  /** Oldest first. */
  messages: PersistedMessage[];
  /** There are older ones: what to ask for the page with them. */
  before?: number;
}

export interface ThreadListener {
  /** Only these; all of them when left out. */
  types?: readonly ThreadEventType[];
  onEvent: (event: ThreadEvent) => void;
  /** The connection was gone for a while and is back, so there may be events
   * that never came: read again what they would have changed. Never called
   * by a host in the same app. */
  onMissed?: () => void;
  /** What was in the thread is gone, or something else now (it was cleared, or
   * compacted): start over. Never called by a host in the same app, whose own
   * window did it. */
  onReplaced?: () => void;
}

export interface HostSubscription {
  /** Resolves once it's listening: nothing that happens after is missed.
   * Stays pending while the host can't be reached, and rejects when it won't
   * say anything about the thread. */
  ready: Promise<void>;
  close: () => void;
}
