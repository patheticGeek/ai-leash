/** What can be open over the settings: the computer to show those of, and the
 * lines the message box grows to. */
export const SETTINGS_SHEETS = ["computer", "lines"] as const;
export type SettingsSheet = (typeof SETTINGS_SHEETS)[number];
