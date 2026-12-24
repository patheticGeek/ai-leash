import { CHARACTERS } from "@ai-leash/core/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import { subscribeCharacter } from "./character";
import {
  defaultCharacterArtwork,
  getCharacterArtwork,
  getCharacterImage,
  MAX_CHARACTER_ARTWORK_SIZE,
  removeCharacterArtwork,
  saveCharacterArtwork,
} from "./characterArtwork";

const storage = new Map<string, string>();

class TestReader {
  result = "data:image/png;base64,dGVzdA==";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  readAsDataURL() {
    this.onload?.();
  }
}

class TestImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    this.onload?.();
  }
}

vi.stubGlobal("localStorage", {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
});
vi.stubGlobal("FileReader", TestReader);
vi.stubGlobal("Image", TestImage);

afterEach(() => {
  storage.clear();
  vi.restoreAllMocks();
});

describe("character artwork", () => {
  it.each(CHARACTERS)(
    "uses $name's built-in illustration and restores it after removing a custom one",
    async ({ id }) => {
      const builtIn = defaultCharacterArtwork(id);
      expect(builtIn).toBeTruthy();
      expect(getCharacterImage(id)).toBe(builtIn);
      await saveCharacterArtwork(
        id,
        new File(["image"], "character.png", { type: "image/png" }),
      );
      expect(getCharacterImage(id)).toContain("data:image/png");
      removeCharacterArtwork(id);
      expect(getCharacterImage(id)).toBe(builtIn);
    },
  );

  it("keeps images per character, notifies views, and removes only the chosen image", async () => {
    const changed = vi.fn();
    const unsubscribe = subscribeCharacter(changed);
    const file = new File(["image"], "kitty.png", { type: "image/png" });
    await saveCharacterArtwork("hello-kitty", file);
    await saveCharacterArtwork("kuromi", file);
    expect(getCharacterArtwork("hello-kitty")).toContain("data:image/png");
    expect(getCharacterArtwork("none")).toBeNull();
    removeCharacterArtwork("hello-kitty");
    expect(getCharacterArtwork("hello-kitty")).toBeNull();
    expect(getCharacterArtwork("kuromi")).not.toBeNull();
    expect(changed).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it("rejects unsupported, oversized, and invalid images without replacing the saved one", async () => {
    const file = new File(["image"], "kitty.png", { type: "image/png" });
    await saveCharacterArtwork("hello-kitty", file);
    await expect(
      saveCharacterArtwork(
        "hello-kitty",
        new File(["x"], "image.svg", { type: "image/svg+xml" }),
      ),
    ).rejects.toThrow("PNG, JPEG, or WebP");
    await expect(
      saveCharacterArtwork(
        "hello-kitty",
        new File(
          [new Uint8Array(MAX_CHARACTER_ARTWORK_SIZE + 1)],
          "large.png",
          {
            type: "image/png",
          },
        ),
      ),
    ).rejects.toThrow("smaller than 1 MB");
    vi.stubGlobal(
      "Image",
      class {
        onerror: (() => void) | null = null;
        set src(_value: string) {
          this.onerror?.();
        }
      },
    );
    await expect(saveCharacterArtwork("hello-kitty", file)).rejects.toThrow(
      "could not be decoded",
    );
    expect(getCharacterArtwork("hello-kitty")).toContain("data:image/png");
    vi.stubGlobal("Image", TestImage);
  });

  it("reports storage failure instead of notifying a successful change", async () => {
    const changed = vi.fn();
    const unsubscribe = subscribeCharacter(changed);
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    await expect(
      saveCharacterArtwork(
        "hello-kitty",
        new File(["x"], "kitty.png", { type: "image/png" }),
      ),
    ).rejects.toThrow("Could not save");
    expect(changed).not.toHaveBeenCalled();
    unsubscribe();
  });
});
