import { describe, expect, it } from "vitest";
import { CHARACTERS } from "./character";
import { characterCopy } from "./characterCopy";

describe("character-specific interface copy", () => {
  it("preserves the original copy for no or unrecognized character", () => {
    const copy = characterCopy("none");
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
      expect(copy.workingFor).not.toBe(characterCopy("none").workingFor);
    },
  );
});
