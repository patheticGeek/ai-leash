// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

import type { Empty } from "./host.ts";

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
};

export type HostLocalTopics = {
};
