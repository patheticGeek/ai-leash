import type { Preferences } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const prefs = vi.hoisted(() => ({
  current: {} as Partial<Preferences>,
  listener: null as
    | null
    | ((next: Partial<Preferences>, prev: Partial<Preferences>) => void),
  save: vi.fn(),
}));
vi.mock("../data/preferences", () => ({
  getPreferences: () => prefs.current,
  savePreferences: prefs.save,
  subscribePreferences: (listener: typeof prefs.listener) => {
    prefs.listener = listener;
    return () => {};
  },
  usePreference: () => prefs.current.character,
}));

import { bootCharacter, setCharacter } from "./character";
import { LS_KEYS } from "./localStorageKeys";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => storage.get(key) ?? null,
  removeItem: (key: string) => storage.delete(key),
});
const styles: string[] = [];
vi.stubGlobal("document", {
  getElementById: () => ({ remove: () => styles.splice(0) }),
  createElement: () => ({ id: "", textContent: "" }),
  head: {
    appendChild: (style: { textContent: string }) =>
      styles.push(style.textContent),
  },
});

beforeEach(() => {
  storage.clear();
  styles.splice(0);
  prefs.current = {};
  prefs.listener = null;
  prefs.save.mockReset();
  prefs.save.mockResolvedValue(undefined);
});

describe("character theme", () => {
  it("hands a window's own selection to the computer once", async () => {
    storage.set(LS_KEYS.character, "kuromi");
    bootCharacter();
    expect(prefs.save).toHaveBeenCalledWith({ character: "kuromi" });
    await vi.waitFor(() => expect(storage.has(LS_KEYS.character)).toBe(false));
  });

  it("keeps the computer's selection over the window's", async () => {
    storage.set(LS_KEYS.character, "kuromi");
    prefs.current = { character: "my-melody" };
    bootCharacter();
    expect(prefs.save).not.toHaveBeenCalled();
    expect(styles).toHaveLength(1);
    await vi.waitFor(() => expect(storage.has(LS_KEYS.character)).toBe(false));
  });

  it("follows the computer's changes, and none takes the theme away", () => {
    bootCharacter();
    expect(styles).toHaveLength(0);
    prefs.listener?.({ character: "keroppi" }, {});
    expect(styles).toHaveLength(1);
    prefs.listener?.({ character: "none" }, { character: "keroppi" });
    expect(styles).toHaveLength(0);
  });

  it("a selection is saved as a preference", async () => {
    await setCharacter("pochacco");
    expect(prefs.save).toHaveBeenCalledWith({ character: "pochacco" });
  });
});
