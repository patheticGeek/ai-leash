import { expect, it } from "vitest";
import {
  describeAsset,
  type GithubRelease,
  isNewerVersion,
  newestRelease,
  releaseAsset,
  releasesPageUrl,
} from "./releases.ts";

const release = (
  tag_name: string,
  changes: Partial<GithubRelease> = {},
): GithubRelease => ({
  tag_name,
  draft: false,
  prerelease: false,
  published_at: "2026-12-24T00:27:04Z",
  assets: [],
  ...changes,
});

const asset = (name: string, size = 0) => ({
  name,
  size,
  browser_download_url: `https://example.com/${name}`,
});

const newest = (
  app: "desktop" | "android",
  ...releases: (string | GithubRelease)[]
) =>
  newestRelease(
    releases.map((r) => (typeof r === "string" ? release(r) : r)),
    app,
  )?.version;

it("picks each app's own newest release", () => {
  const tags = ["android-v0.2.2", "desktop-v0.2.2001", "v0.2.953"];
  expect(newest("desktop", ...tags)).toBe("0.2.2001");
  expect(newest("android", ...tags)).toBe("0.2.2");
  expect(newest("android", "desktop-v0.2.2001", "v0.2.953")).toBeUndefined();
});

it("goes by the version, not by the order or the text", () => {
  expect(
    newest(
      "desktop",
      "desktop-v0.2.9999",
      "desktop-v0.2.10000",
      "desktop-v0.2.2001",
    ),
  ).toBe("0.2.10000");
});

it("takes the desktop's old tags only when there's no other", () => {
  expect(newest("desktop", "android-v0.2.2", "v0.2.952", "v0.2.953")).toBe(
    "0.2.953",
  );
  expect(newest("desktop", "v9.0.1", "desktop-v0.2.2001")).toBe("0.2.2001");
});

it("skips drafts, prereleases and tags that aren't a version", () => {
  expect(
    newest(
      "desktop",
      release("desktop-v0.2.2003", { draft: true }),
      release("desktop-v0.2.2002", { prerelease: true }),
      "desktop-v0.2.x",
      "desktop-v3000",
      "desktop-v",
      "desktop-v0.2.2001",
    ),
  ).toBe("0.2.2001");
  expect(newest("desktop", "build-938-1061750", "nightly")).toBeUndefined();
  expect(newest("desktop")).toBeUndefined();
});

it("compares versions by their numbers", () => {
  expect(isNewerVersion("0.2.10", "0.2.9")).toBe(true);
  expect(isNewerVersion("0.3", "0.2.9")).toBe(true);
  expect(isNewerVersion("0.2.9", "0.2.9")).toBe(false);
  expect(isNewerVersion("0.2.0", "0.2")).toBe(false);
  expect(isNewerVersion("0.2.9", "0.2.10")).toBe(false);
});

it("finds a release's files by their names", () => {
  const names = {
    dmgAppleSilicon: "ai-leash_v0.2.2001_81f4811_aarch64.dmg",
    exe: "ai-leash_v0.2.2001_81f4811_x86_64-setup.exe",
    deb: "ai-leash_v0.2.2001_81f4811_x86_64.deb",
    tarGz: "ai-leash_v0.2.2001_81f4811_x86_64.tar.gz",
    apk: "ai-leash_v0.2.2_b42dfd7_android-arm64.apk",
  } as const;
  const found = newestRelease(
    [
      release("desktop-v0.2.2001", {
        assets: Object.values(names).map((name) => asset(name)),
      }),
    ],
    "desktop",
  );
  if (!found) throw new Error("No release");
  for (const file of Object.keys(names) as (keyof typeof names)[]) {
    expect(releaseAsset(found, file)?.name).toBe(names[file]);
  }
  expect(releaseAsset(found, "dmgIntel")).toBeUndefined();
  const intel = asset("ai-leash_v0.2.2001_81f4811_x86_64.dmg");
  expect(
    releaseAsset({ ...found, assets: [...found.assets, intel] }, "dmgIntel"),
  ).toBe(intel);
});

it("says how big a file is and what it's for", () => {
  const says = (name: string) => describeAsset(asset(name, 16_083_674));
  expect(says("ai-leash_v0.2.2001_81f4811_x86_64.deb")).toBe("15 MB · x86_64");
  expect(says("ai-leash_v0.2.2001_81f4811_aarch64.dmg")).toBe(
    "15 MB · Apple silicon",
  );
  expect(says("ai-leash_v0.2.2_b42dfd7_android-arm64.apk")).toBe(
    "15 MB · arm64",
  );
  expect(says("ai-leash.deb")).toBe("15 MB");
});

it("links to one app's releases", () => {
  expect(releasesPageUrl("android")).toBe(
    "https://github.com/patheticGeek/ai-leash/releases?q=android&expanded=true",
  );
});
