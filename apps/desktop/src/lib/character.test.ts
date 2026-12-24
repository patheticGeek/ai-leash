import { beforeEach, describe, expect, it, vi } from "vitest";

const { getTheme, setTheme } = vi.hoisted(() => ({
  getTheme: vi.fn(),
  setTheme: vi.fn(),
}));
vi.mock("./tauriApi", () => ({
  api: { getCharacterTheme: getTheme, setCharacterTheme: setTheme },
}));

import {
  bootCharacter,
  getCharacterId,
  setCharacter,
  subscribeCharacter,
} from "./character";
import { LS_KEYS } from "./localStorageKeys";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => storage.get(key) ?? null,
});
vi.stubGlobal("document", {
  getElementById: () => null,
  createElement: () => ({ id: "", textContent: "" }),
  head: { appendChild: () => {} },
});

beforeEach(() => {
  storage.clear();
  getTheme.mockReset();
  setTheme.mockReset();
  setTheme.mockResolvedValue(undefined);
});

describe("character theme synchronization", () => {
  it("migrates the local selection once and restores backend selections thereafter", async () => {
    storage.set(LS_KEYS.character, "kuromi");
    getTheme.mockResolvedValue({ id: "none", persisted: false });
    await bootCharacter();
    expect(setTheme).toHaveBeenCalledWith("kuromi");
    expect(getCharacterId()).toBe("kuromi");

    getTheme.mockResolvedValue({ id: "my-melody", persisted: true });
    setTheme.mockClear();
    await bootCharacter();
    expect(setTheme).not.toHaveBeenCalled();
    expect(getCharacterId()).toBe("my-melody");
  });

  it("only publishes successful selections, including clearing, and permits retry", async () => {
    getTheme.mockResolvedValue({ id: "kuromi", persisted: true });
    await bootCharacter();
    const changed = vi.fn();
    const unsubscribe = subscribeCharacter(changed);
    setTheme.mockRejectedValueOnce(new Error("disk full"));
    await expect(setCharacter("hello-kitty")).rejects.toThrow("disk full");
    expect(getCharacterId()).toBe("kuromi");
    expect(changed).not.toHaveBeenCalled();
    await setCharacter("none");
    expect(getCharacterId()).toBe("none");
    expect(changed).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("serializes selections and does not publish an in-flight change", async () => {
    getTheme.mockResolvedValue({ id: "none", persisted: true });
    await bootCharacter();
    let finish = () => {};
    setTheme.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = setCharacter("kuromi");
    const second = setCharacter("keroppi");
    await vi.waitFor(() => expect(setTheme).toHaveBeenCalledTimes(1));
    expect(getCharacterId()).toBe("none");
    finish();
    await Promise.all([first, second]);
    expect(setTheme.mock.calls.map(([id]) => id)).toEqual([
      "kuromi",
      "keroppi",
    ]);
    expect(getCharacterId()).toBe("keroppi");
  });
});
