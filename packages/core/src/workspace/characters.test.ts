import { describe, expect, it } from "vitest";
import {
  CHARACTERS,
  characterCopy,
  characterMode,
  findCharacter,
  NO_CHARACTER,
} from "./characters.ts";

describe("character themes", () => {
  it("has unique ids, none of them the no-theme id", () => {
    const ids = CHARACTERS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(NO_CHARACTER);
    expect(findCharacter(NO_CHARACTER)).toBeUndefined();
  });

  it("is dark unless a character says otherwise", () => {
    expect(characterMode(NO_CHARACTER)).toBe("dark");
    expect(characterMode("hello-kitty")).toBe("light");
    expect(characterMode("kuromi")).toBe("dark");
  });
});

describe("character-specific interface copy", () => {
  it("preserves the original copy for no or unrecognized character", () => {
    const copy = characterCopy(NO_CHARACTER);
    expect(copy.composer).toBe("Ask the agent");
    expect(copy.workingFor).toBe("Working for");
    expect(copy.workedFor).toBe("Worked for");
    expect(copy.waiting).toBe("Waiting");
    expect(characterCopy("__proto__")).toBe(copy);
  });

  it.each(CHARACTERS)(
    "keeps $name's actions recognizable while adding themed wording",
    ({ id }) => {
      const copy = characterCopy(id);
      expect(copy.composer.toLowerCase()).toContain("agent");
      expect(copy.waiting.toLowerCase()).toContain("agent");
      expect(copy.workingFor).not.toBe(characterCopy(NO_CHARACTER).workingFor);
    },
  );
});
