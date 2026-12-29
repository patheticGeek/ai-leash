/** What a project on Home opens on, by a tap. */
export const PROJECT_OPENS = [
  { value: "board", name: "Board" },
  { value: "thread", name: "Project thread" },
] as const;
export type ProjectOpens = (typeof PROJECT_OPENS)[number]["value"];
