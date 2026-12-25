/** The menu of what can be done to a project, and what it leads to, which takes
 * its place. */
export const PROJECT_ACTION_SHEETS = ["menu", "remove"] as const;

export type ProjectActionSheet = (typeof PROJECT_ACTION_SHEETS)[number];
