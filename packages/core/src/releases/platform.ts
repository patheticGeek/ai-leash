export type Platform = "linux" | "macos" | "windows" | "android" | "ios";

/** What a browser says of the device it runs on. */
export interface PlatformHints {
  userAgent: string;
  /** `navigator.userAgentData?.platform`, which only some browsers have. */
  platform?: string;
  /** `navigator.maxTouchPoints` */
  maxTouchPoints?: number;
}

const BY_NAME: Record<string, Platform> = {
  Android: "android",
  iOS: "ios",
  Linux: "linux",
  macOS: "macos",
  Windows: "windows",
};

/** Null for one there's no app for, such as ChromeOS, or that isn't known. */
export function detectPlatform({
  userAgent,
  platform,
  maxTouchPoints = 0,
}: PlatformHints): Platform | null {
  // Before the platform's name, which can say Linux on an Android phone. Its
  // user agent says Linux too, and an iPhone's Mac OS X.
  if (/Android/.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  // "Unknown" and "" are what browsers say when they'd rather not.
  if (platform && platform !== "Unknown") return BY_NAME[platform] ?? null;
  if (/Windows NT/.test(userAgent)) return "windows";
  // An iPad says it's a Mac, but no Mac has a touch screen.
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? "ios" : "macos";
  return /Linux/.test(userAgent) ? "linux" : null;
}
