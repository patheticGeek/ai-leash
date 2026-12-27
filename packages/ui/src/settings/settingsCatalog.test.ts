import { describe, expect, it } from "vitest";
import {
  searchableSettings,
  settingMatchesSearch,
  THREAD_DEFAULT_ROLES,
} from "./settingsCatalog";

const SEARCHABLE_SETTINGS = searchableSettings({
  enter: "Enter",
  newLine: "Shift+Enter",
  send: "Ctrl+Enter",
});

// The panels' source, to read the titles of their cards and rows.
const TABS = import.meta.glob<string>(["./*.tsx", "!./*.stories.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// Every literal `title="…"` on a settings row (`SettingsRow`) or card
// (`SettingsCard`).
function titles(tag: "row" | "card"): Set<string> {
  const pattern =
    tag === "row"
      ? /<SettingsRow\b[^>]*?\btitle="([^"]+)"/gs
      : /<SettingsCard\b[^>]*?\btitle="([^"]+)"/gs;
  const found = new Set<string>();
  for (const source of Object.values(TABS)) {
    for (const match of source.matchAll(pattern)) found.add(match[1]);
  }
  return found;
}

// Rows that search reaches some other way: through their card's entry, or
// read-only details of the About panel (its "Version" entry opens it).
const FOUND_THROUGH_ANOTHER_ENTRY = new Set([
  // "Default model per thread type" scrolls to their card.
  "Side thread",
  "Project thread",
  "Sub-agent",
  "Task and other threads",
  // In both font cards; "Interface font" and "Code font" scroll to those.
  "Font family",
  "Size",
  // "Desktop notifications" scrolls to its first row, above these.
  "When a turn finishes",
  "When the agent asks a question",
  "When a tool call needs approval",
  "When a turn fails or hits a rate limit",
  "Play a sound",
  "Flash the taskbar icon",
  // About.
  "Build",
  "Commit",
  "App id",
  "Links",
  "Source code",
  "Website",
]);

describe("settings search catalog", () => {
  const rows = new Set([
    ...titles("row"),
    ...THREAD_DEFAULT_ROLES.map((r) => r.title),
    // `BrowserSettings`'s two `ClearData`s.
    "Clear browsing data",
    "Clear agents' browsing data",
  ]);
  const anchors = new Set([
    ...rows,
    ...titles("card"),
    // `FontsSettings`'s cards, titled `${name} text`.
    "Interface text",
    "Code text",
  ]);

  it("has an entry for every settings row", () => {
    const searchable = new Set(
      SEARCHABLE_SETTINGS.map((s) => s.row ?? s.title),
    );
    const missing = [...rows].filter(
      (title) =>
        !searchable.has(title) && !FOUND_THROUGH_ANOTHER_ENTRY.has(title),
    );
    expect(missing).toEqual([]);
  });

  it("scrolls only to cards and rows that exist", () => {
    const targets = SEARCHABLE_SETTINGS.filter((s) => s.panel !== "agents").map(
      (s) => s.row ?? s.title,
    );
    expect(targets.filter((t) => !anchors.has(t))).toEqual([]);
  });

  it("matches each word of the query, in any field", () => {
    const find = (query: string) =>
      SEARCHABLE_SETTINGS.filter((s) => settingMatchesSearch(s, query)).map(
        (s) => s.title,
      );
    expect(find("limit resume")).toContain(
      "Resume automatically when a limit resets",
    );
    expect(find("task threads")).toContain("Task threads in the nav panel");
    expect(find("thread width")).toContain("Max transcript width");
    expect(find("compose nonsense")).toEqual([]);
  });
});
