// The nav panel's row ids, for the rows that aren't a thread (whose id is the
// thread's own): what `useRowList` tracks focus by.
export const projectRowId = (path: string) => `project:${path}`;
export const boardRowId = (path: string) => `board:${path}`;
export const MORE_PROJECTS_ROW = "more-projects";
export const DONE_ROW = "done";
export const MORE_DONE_ROW = "more-done";

// How many done threads show until "Show all", so a long backlog doesn't
// fill the open Done group.
export const VISIBLE_DONE = 5;
