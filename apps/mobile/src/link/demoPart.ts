// What the demo's computer can be asked (`demoHost.ts`) is in parts, each about
// one thing the phone does.

import type { HostError, HostMethods, HostTopics } from "@ai-leash/core/types";

export type DemoMethods = {
  [M in keyof HostMethods]?: (
    params: HostMethods[M]["params"],
  ) => HostMethods[M]["result"];
};

/** How it is now, and what to tell of a change: none for one whose events are
 * told as they happen. */
export type DemoTopics = {
  [T in keyof HostTopics]?: {
    state: (params: HostTopics[T]["params"]) => HostTopics[T]["state"];
    changes?: (
      now: HostTopics[T]["state"],
      before: HostTopics[T]["state"],
    ) => HostTopics[T]["event"][];
  };
};

export interface DemoPart {
  methods: DemoMethods;
  topics: DemoTopics;
  /** Something changed: what follows from that by itself. */
  settle?: () => void;
  /** The demo is gone. */
  forget?: () => void;
}

export const notFound = (message: string): HostError => ({
  code: "not_found",
  message,
});

export const failed = (message: string): HostError => ({
  code: "failed",
  message,
});
