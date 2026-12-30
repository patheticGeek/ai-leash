import { THREAD_DEFAULT_ROLES } from "../settings/settingsCatalog";

type Role = (typeof THREAD_DEFAULT_ROLES)[number]["kind"];
const ROLE_PAGES = ["models", "effort", "permission"] as const;

/** A thread type's defaults, or one of that sheet's pages. */
export type ThreadDefaultSheetName =
  | Role
  | `${Role}-${(typeof ROLE_PAGES)[number]}`;

/** What can be open over the settings and the pages under them: the computer
 * to show those of, the lines the message box grows to, what a project opens on
 * and how its board is sorted, the computer's default
 * agent, and each thread type's defaults. */
export type SettingsSheet =
  | "computer"
  | "lines"
  | "project-opens"
  | "board-sort"
  | "default-agent"
  | ThreadDefaultSheetName;

export const SETTINGS_SHEETS: readonly SettingsSheet[] = [
  "computer",
  "lines",
  "project-opens",
  "board-sort",
  "default-agent",
  ...THREAD_DEFAULT_ROLES.flatMap(({ kind }) => [
    kind,
    ...ROLE_PAGES.map((page) => `${kind}-${page}` as const),
  ]),
];
