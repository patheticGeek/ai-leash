// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

export type AddProjectParams = { 
/**
 * The whole path of a folder on the host.
 */
rootPath: string, };

/**
 * Where there's nothing to say, either way.
 */
export type Empty = Record<symbol, never>;

export type ErrorCode = "invalid_request" | "invalid_params" | "unknown_method" | "unknown_topic" | "not_allowed" | "not_found" | "failed" | "internal" | "unknown";

/**
 * The host's message. The types are a topic's own where the host writes one.
 */
export type FromHost = { "type": "response", id: string, result?: unknown, error?: HostError, } | { "type": "event", id: string, state?: unknown, events?: Array<unknown>, error?: HostError, } | { "type": "unknown" };

/**
 * Why something wasn't done.
 */
export type HostError = { code: ErrorCode, 
/**
 * For the user.
 */
message: string, 
/**
 * What the caller needs to go on from here. Its shape is the method's.
 */
data?: unknown, };

/**
 * A project: a folder the user added, or one a thread is in.
 */
export type Project = { id: string, 
/**
 * Its folder on the host.
 */
rootPath: string, name: string, lastOpenedAt: number, 
/**
 * The picture its folder uses as its icon, from there on. `projects.icon`
 * has it.
 */
iconPath?: string, 
/**
 * All of its threads, those too that are done, and its board's own: what
 * goes with it. Left out when none.
 */
threadCount?: number, };

export type ProjectIcon = { 
/**
 * `data:image/…;base64,…`. Left out when it has no icon, or that can't be
 * read.
 */
dataUrl?: string, };

export type ProjectList = { 
/**
 * In the user's order.
 */
projects: Array<Project>, };

export type ProjectParams = { projectId: string, };

export type ProjectResult = { project: Project, };

export type ProjectsEvent = { "type": "changed", projects: Array<Project>, } | { "type": "unknown" };

export type RenameProjectParams = { projectId: string, 
/**
 * Not empty.
 */
name: string, };

export type ReorderProjectsParams = { 
/**
 * The first of them first. One that's left out goes after these.
 */
projectIds: Array<string>, };

export type HostMethods = {
  /**
   * The projects, in the user's order. The topic `projects` has the same,
   * and tells when it changes.
   */
  "projects.list": { params: Empty; result: ProjectList };
  /**
   * Adds a folder as the last project. One that's there already stays where
   * it is.
   */
  "projects.add": { params: AddProjectParams; result: ProjectResult };
  /**
   * The user went to it: it's now the one opened last.
   */
  "projects.open": { params: ProjectParams; result: Empty };
  /**
   * Names it. Its folder keeps its own name.
   */
  "projects.rename": { params: RenameProjectParams; result: Empty };
  /**
   * Puts the projects in this order.
   */
  "projects.reorder": { params: ReorderProjectsParams; result: Empty };
  /**
   * Takes it out of the app, with its board and all of its threads. Its
   * folder stays.
   */
  "projects.remove": { params: ProjectParams; result: Empty };
  /**
   * The picture its folder uses as its icon (`iconPath`).
   */
  "projects.icon": { params: ProjectParams; result: ProjectIcon };
};

export type HostTopics = {
  /**
   * The projects, in the user's order.
   */
  "projects": { params: Empty; state: ProjectList; event: ProjectsEvent };
};

/** What a caller has to be allowed for each method. */
export const METHOD_ACCESS = {
  "projects.list": "read",
  "projects.add": "read_write",
  "projects.open": "read_write",
  "projects.rename": "read_write",
  "projects.reorder": "read_write",
  "projects.remove": "read_write",
  "projects.icon": "read",
} as const;
