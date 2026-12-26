// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

import type { CheckoutRef, Empty, PickParams } from "./host.ts";

export type ImportPicksParams = { picks: Array<PickParams>, };

export type ImportProjectsParams = { 
/**
 * In their order.
 */
rootPaths: Array<string>, };

export type HostLocalMethods = {
  /**
   * Adds the projects a window kept itself, up to 0.2. Unlike
   * `projects.add` it takes a folder that isn't there right now.
   */
  "projects.import": { params: ImportProjectsParams; result: Empty };
  /**
   * Takes the picks a window kept itself, up to 0.2, for threads that have
   * none. Those that are gone are passed over.
   */
  "threads.import_picks": { params: ImportPicksParams; result: Empty };
  /**
   * What the window shows the files of: its watcher goes there, and what
   * it asks for without a thread is looked up there.
   */
  "window.show_checkout": { params: CheckoutRef; result: Empty };
};

export type HostLocalTopics = {
};
