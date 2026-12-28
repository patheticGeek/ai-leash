import { describe, expect, it } from "vitest";
import { slotIn } from "./tabSlot";

const box = (left: number, width = 100) => ({
  left,
  width,
  top: 10,
  height: 20,
});
const TABS = [box(0), box(100), box(200)];

describe("slotIn", () => {
  it("takes the slot before the first tab whose middle is past the pointer", () => {
    expect(slotIn(TABS, null, 20, 20)).toBe(0);
    expect(slotIn(TABS, null, 60, 20)).toBe(1);
    expect(slotIn(TABS, null, 149, 20)).toBe(1);
    expect(slotIn(TABS, null, 151, 20)).toBe(2);
    expect(slotIn(TABS, null, 900, 20)).toBe(3);
  });

  it("is the end over the pane's content, and 0 in an empty strip", () => {
    expect(slotIn(TABS, null, 20, 300)).toBe(3);
    expect(slotIn([], null, 20, 20)).toBe(0);
  });

  it("stays put once the placeholder has pushed the tabs along", () => {
    // The placeholder at slot 1, so the last two tabs moved over by its width.
    const placeholder = box(100, 80);
    const pushed = [box(0), box(180), box(280)];
    expect(slotIn(pushed, placeholder, 60, 20)).toBe(1);
    expect(slotIn(pushed, placeholder, 140, 20)).toBe(1);
    expect(slotIn(pushed, placeholder, 160, 20)).toBe(2);
  });
});
