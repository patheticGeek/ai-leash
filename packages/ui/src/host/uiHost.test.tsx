import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UiHostProvider } from "./UiHostProvider";
import { createStaticUiHost, type UiHost, useUiHost } from "./uiHost";

// React only checks `act` usage where this is set.
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Renders a component that reads the host, and returns what it read (or
// what it threw).
function readHost(wrap?: UiHost): UiHost {
  let seen: UiHost | undefined;
  function Reader() {
    seen = useUiHost();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => {
    root.render(
      wrap ? (
        <UiHostProvider host={wrap}>
          <Reader />
        </UiHostProvider>
      ) : (
        <Reader />
      ),
    );
  });
  act(() => root.unmount());
  if (!seen) throw new Error("Reader didn't render");
  return seen;
}

// React logs the render error it rethrows; keep the run quiet.
afterEach(() => vi.restoreAllMocks());

describe("createStaticUiHost", () => {
  it("uses the browser's APIs by default", async () => {
    const host = createStaticUiHost();
    const writeText = vi.fn(async (_text: string) => {});
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
      writeText,
    } as unknown as Clipboard);
    await host.copyText("hi");
    expect(writeText).toHaveBeenCalledWith("hi");

    const open = vi.spyOn(window, "open").mockReturnValue(null);
    host.openExternal("https://example.com");
    expect(open).toHaveBeenCalledWith(
      "https://example.com",
      "_blank",
      "noopener,noreferrer",
    );

    vi.spyOn(Date, "now").mockReturnValue(42);
    expect(host.now()).toBe(42);
    expect(host.openLink("docs/a.md", null)).toBe(false);
    expect(host.assetUrl?.("/tmp/a.png")).toBe("/tmp/a.png");
  });

  it("replaces only the ports it's given", () => {
    const now = () => 1_000;
    const openPath = vi.fn();
    const host = createStaticUiHost({ now, openPath });
    expect(host.now).toBe(now);
    host.openPath("/repo/a.ts", 3);
    expect(openPath).toHaveBeenCalledWith("/repo/a.ts", 3);
    expect(host.openLink("x", null)).toBe(false);
  });
});

describe("useUiHost", () => {
  it("returns the nearest provider's host", () => {
    const host = createStaticUiHost({ now: () => 7 });
    expect(readHost(host)).toBe(host);
  });

  it("throws a clear error outside a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => readHost()).toThrow(/no UiHostProvider above this view/);
  });
});
