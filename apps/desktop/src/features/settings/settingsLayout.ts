import * as stylex from "@stylexjs/stylex";

/** The DOM id of a card or row with this title, so a hint or a search result
 * can scroll it into view (`SettingsModal`). */
export function settingAnchorId(title: string): string {
  return `setting-${title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

export const settingsPanel = stylex.create({
  root: { containerType: "inline-size", containerName: "settings-panel" },
});
