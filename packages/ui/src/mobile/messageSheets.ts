/** The pages who answers and how are picked on, each opened from its row
 * (`OptionsSheet`). */
export const OPTION_PAGES = ["models", "effort", "permission"] as const;
export type OptionPage = (typeof OPTION_PAGES)[number];

export const isOptionPage = (name: string | null): name is OptionPage =>
  OPTION_PAGES.some((page) => page === name);

/** What a message box opens, over whichever screen it's on (`MessageSheets`).
 * Those after `options` are its pages. */
export const MESSAGE_SHEETS = [
  "attach",
  "help",
  "error",
  "blocked",
  "options",
  "usage",
  ...OPTION_PAGES,
] as const;
export type MessageSheet = (typeof MESSAGE_SHEETS)[number];
