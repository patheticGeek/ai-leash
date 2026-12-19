import { describe, expect, it } from "vitest";
import { type CopilotClientLike, CopilotEngine } from "../src/engine.js";
import { copilotExecutable, protocolMismatchMessage } from "../src/runtime.js";
import { parseSettings } from "../src/settings.js";

const onPath = (found?: string) => (name: string) =>
  name === "copilot" ? found : undefined;
const exists =
  (...paths: string[]) =>
  (p: string) =>
    paths.includes(p);

describe("the Copilot CLI the adapter runs", () => {
  it("defaults to `copilot` on PATH", () => {
    expect(parseSettings([]).executable).toBe("path");
    expect(
      copilotExecutable("path", {}, onPath("/usr/bin/copilot"), exists()),
    ).toBe("/usr/bin/copilot");
  });

  it("takes COPILOT_CLI_PATH over PATH, like the SDK", () => {
    expect(
      copilotExecutable(
        "path",
        { COPILOT_CLI_PATH: "/opt/copilot" },
        onPath("/usr/bin/copilot"),
        exists("/opt/copilot"),
      ),
    ).toBe("/opt/copilot");
    expect(() =>
      copilotExecutable(
        "path",
        { COPILOT_CLI_PATH: "/gone/copilot" },
        onPath("/usr/bin/copilot"),
        exists(),
      ),
    ).toThrow("isn't at /gone/copilot (COPILOT_CLI_PATH)");
  });

  it("fails clearly when there's no copilot", () => {
    expect(() => copilotExecutable("path", {}, onPath(), exists())).toThrow(
      "GitHub Copilot CLI isn't installed: no `copilot` on PATH",
    );
  });

  it("takes an absolute path from --copilot-executable", () => {
    const choice = parseSettings([
      "--copilot-executable=/home/me/copilot",
    ]).executable;
    expect(
      copilotExecutable(choice, {}, onPath(), exists("/home/me/copilot")),
    ).toBe("/home/me/copilot");
    expect(() => copilotExecutable(choice, {}, onPath(), exists())).toThrow(
      "isn't at /home/me/copilot (--copilot-executable)",
    );
    expect(() => parseSettings(["--copilot-executable=copilot"])).toThrow(
      "--copilot-executable must be path|bundled|<absolute path>",
    );
  });

  it("`bundled` is the SDK's in-process runtime: no CLI path", () => {
    expect(
      copilotExecutable("bundled", {}, onPath("/usr/bin/copilot"), exists()),
    ).toBeUndefined();
  });
});

// The SDK's own wording (`@microsoft/copilot-sdk` 2.0.15 `dist/client.js`).
const NEWER =
  "SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 5. Please update your SDK or server to ensure compatibility.";
const UNREPORTED =
  "SDK protocol version mismatch: SDK supports versions 4-4, but server does not report a protocol version. Please update your server to ensure compatibility.";

describe("a Copilot CLI on another SDK protocol", () => {
  it("says to update AI Leash or the CLI, with both versions", () => {
    expect(protocolMismatchMessage(new Error(NEWER), "1.0.140")).toBe(
      "Your Copilot CLI 1.0.140 speaks protocol 5, but this version of AI Leash supports protocol 4. Update AI Leash or your Copilot CLI.",
    );
    expect(protocolMismatchMessage(new Error(UNREPORTED))).toBe(
      "Your Copilot CLI doesn't report a protocol version, but this version of AI Leash supports protocol 4. Update AI Leash or your Copilot CLI.",
    );
    expect(
      protocolMismatchMessage(
        new Error(NEWER.replace("versions 4-4", "versions 3-4")),
      ),
    ).toContain("supports protocols 3–4");
  });

  it("leaves any other error alone", () => {
    expect(protocolMismatchMessage(new Error("spawn EACCES"))).toBeUndefined();
  });

  it("is what a session start fails with, and the next start tries again", async () => {
    let starts = 0;
    const client = {
      start: async () => {
        starts++;
        throw new Error(NEWER);
      },
    } as unknown as CopilotClientLike;
    const engine = new CopilotEngine({
      client: () => client,
      version: "0.0.0",
      cliVersion: async () => "1.0.140",
    });
    const failure = await engine.catalog().catch((e: Error) => e);
    expect((failure as Error).message).toBe(
      "Your Copilot CLI 1.0.140 speaks protocol 5, but this version of AI Leash supports protocol 4. Update AI Leash or your Copilot CLI.",
    );
    expect(((failure as Error).cause as Error).message).toBe(NEWER);
    await engine.catalog().catch(() => {});
    expect(starts).toBe(2);
  });
});
