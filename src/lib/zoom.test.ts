import { describe, expect, it } from "vitest";
import {
  clampZoom,
  fitScale,
  stepZoom,
  wheelZoomFactor,
  zoomForKey,
} from "./zoom";

describe("zoom", () => {
  it("steps to the next step either way", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.6, 1)).toBe(0.75);
    expect(stepZoom(0.6, -1)).toBe(0.5);
    expect(stepZoom(8, 1)).toBe(8);
    expect(stepZoom(0.1, -1)).toBe(0.1);
  });

  it("clamps", () => {
    expect(clampZoom(100)).toBe(8);
    expect(clampZoom(0.001)).toBe(0.1);
  });

  it("fits without upscaling", () => {
    expect(
      fitScale({ width: 200, height: 100 }, { width: 100, height: 100 }),
    ).toBe(0.5);
    expect(
      fitScale({ width: 10, height: 10 }, { width: 100, height: 100 }),
    ).toBe(1);
    expect(fitScale({ width: 0, height: 0 }, { width: 100, height: 100 })).toBe(
      1,
    );
  });

  it("zooms in on a wheel up", () => {
    expect(wheelZoomFactor(-10)).toBeGreaterThan(1);
    expect(wheelZoomFactor(10)).toBeLessThan(1);
  });

  it("maps keys", () => {
    expect(zoomForKey("+", 1)).toBe(1.25);
    expect(zoomForKey("-", 1)).toBe(0.75);
    expect(zoomForKey("0", 2)).toBe("fit");
    expect(zoomForKey("1", 2)).toBe(1);
    expect(zoomForKey("a", 2)).toBeNull();
  });
});
