import { expect, it } from "vitest";
import { detectPlatform } from "./platform.ts";

const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

it.each([
  [
    "linux",
    "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0",
  ],
  [
    "linux",
    "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0",
  ],
  ["macos", MAC],
  [
    "windows",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0",
  ],
  [
    "android",
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  ],
  [
    "android",
    "Mozilla/5.0 (Android 16; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0",
  ],
  [
    "ios",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  ],
  [
    null,
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  ],
  [null, ""],
])("reads %s from the user agent", (platform, userAgent) => {
  expect(detectPlatform({ userAgent })).toBe(platform);
});

it("tells an iPad from a Mac", () => {
  expect(detectPlatform({ userAgent: MAC, maxTouchPoints: 5 })).toBe("ios");
  expect(detectPlatform({ userAgent: MAC, maxTouchPoints: 0 })).toBe("macos");
});

it("prefers what the browser says outright", () => {
  const says = (platform: string) =>
    detectPlatform({ userAgent: MAC, platform });
  expect(says("Windows")).toBe("windows");
  expect(says("Android")).toBe("android");
  expect(says("Chrome OS")).toBeNull();
  expect(says("Unknown")).toBe("macos");
  expect(says("")).toBe("macos");
});

it("believes a phone's user agent over a desktop platform", () => {
  const says = (device: string, platform: string) =>
    detectPlatform({ userAgent: `Mozilla/5.0 (${device})`, platform });
  expect(says("Linux; Android 10; K", "Linux")).toBe("android");
  expect(says("iPhone; CPU iPhone OS 18_5 like Mac OS X", "macOS")).toBe("ios");
  expect(says("iPad; CPU OS 18_5 like Mac OS X", "macOS")).toBe("ios");
});
