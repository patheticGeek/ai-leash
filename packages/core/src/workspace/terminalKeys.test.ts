import { describe, expect, it } from "vitest";
import { modifiedText, terminalKeySequence } from "./terminalKeys.ts";

const none = { ctrl: false, alt: false };
const ctrl = { ctrl: true, alt: false };
const alt = { ctrl: false, alt: true };

describe("terminalKeySequence", () => {
  it("sends the cursor keys as the program asked for them", () => {
    expect(terminalKeySequence("up", none, false)).toBe("\x1b[A");
    expect(terminalKeySequence("home", none, false)).toBe("\x1b[H");
    expect(terminalKeySequence("left", none, true)).toBe("\x1bOD");
    expect(terminalKeySequence("end", none, true)).toBe("\x1bOF");
  });

  it("says which modifiers are held", () => {
    expect(terminalKeySequence("right", ctrl, true)).toBe("\x1b[1;5C");
    expect(terminalKeySequence("down", alt, false)).toBe("\x1b[1;3B");
    expect(terminalKeySequence("pageUp", none, false)).toBe("\x1b[5~");
    expect(terminalKeySequence("pageDown", ctrl, false)).toBe("\x1b[6;5~");
  });

  it("sends the others as typed", () => {
    expect(terminalKeySequence("escape", none, false)).toBe("\x1b");
    expect(terminalKeySequence("tab", alt, false)).toBe("\x1b\t");
    expect(terminalKeySequence("|", none, false)).toBe("|");
    expect(terminalKeySequence("/", ctrl, false)).toBe("\x1f");
  });
});

describe("modifiedText", () => {
  it("makes control characters", () => {
    expect(modifiedText("c", ctrl)).toBe("\x03");
    expect(modifiedText("D", ctrl)).toBe("\x04");
    expect(modifiedText("[", ctrl)).toBe("\x1b");
    expect(modifiedText(" ", ctrl)).toBe("\0");
    expect(modifiedText("1", ctrl)).toBe("1");
  });

  it("puts Escape before what Alt goes with", () => {
    expect(modifiedText("bc", alt)).toBe("\x1bbc");
    expect(modifiedText("a", { ctrl: true, alt: true })).toBe("\x1b\x01");
  });
});
