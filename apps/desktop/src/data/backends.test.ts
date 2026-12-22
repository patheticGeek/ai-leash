import type { BackendConfig } from "@ai-leash/core/types";
import { isUsable } from "@ai-leash/core/workspace";
import { describe, expect, it } from "vitest";
import { builtinAgent, defaultBackendId } from "./backends";

const acp = (id: string, extra: Partial<BackendConfig> = {}): BackendConfig =>
  ({
    id,
    label: id,
    enabled: true,
    kind: "acp",
    launchCommand: "agent",
    ...extra,
  }) as BackendConfig;

describe("built-in agents", () => {
  it("can't be used while not installed, apart from being turned off", () => {
    expect(isUsable(acp("a"))).toBe(true);
    expect(isUsable(acp("a", { enabled: false }))).toBe(false);
    expect(isUsable(acp("a", { unavailable: "Install Claude Code" }))).toBe(
      false,
    );
  });

  it("keep the chosen default while it's only not installed", () => {
    const claude = acp("acp-preset-claude-code", {
      builtin: true,
      unavailable: "Install Claude Code",
    });
    const copilot = acp("acp-preset-github-copilot", { builtin: true });
    const registry = {
      backends: [claude, copilot],
      defaultBackendId: claude.id,
    };
    expect(defaultBackendId(registry)).toBe(copilot.id);
    expect(
      defaultBackendId({
        ...registry,
        backends: [{ ...claude, unavailable: null }, copilot],
      }),
    ).toBe(claude.id);
  });

  it("match Rust's presets", () => {
    expect(builtinAgent("acp-preset-claude-code")?.adapter).toBe(
      "ai-leash:acp-claude",
    );
    expect(builtinAgent("acp-preset-github-copilot")?.optOut).toBe(
      "copilot --acp",
    );
    expect(builtinAgent("acp-preset-gemini")).toBeUndefined();
  });
});
