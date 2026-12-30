import type { ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { beforeEach, expect, it, vi } from "vitest";
import { enableTerminalLinks } from "./terminalLinks";

const openExternal = vi.hoisted(() => vi.fn());
vi.mock("../app/uiHost", () => ({ desktopUiHost: { openExternal } }));

// A terminal with one line of output, as far as links need one.
function fakeTerminal(text: string) {
  let provider: ILinkProvider | undefined;
  const cell = {
    chars: "",
    getChars: () => cell.chars,
    getWidth: () => 1,
  };
  const line = {
    length: text.length,
    isWrapped: false,
    translateToString: () => text,
    getCell: (i: number) => {
      cell.chars = text[i] ?? "";
      return cell;
    },
  };
  const element = {
    title: "",
    removeAttribute: () => {
      element.title = "";
    },
  };
  const term = {
    cols: text.length,
    element,
    options: {} as Terminal["options"],
    buffer: {
      active: {
        getLine: (y: number) => (y === 0 ? line : undefined),
        getNullCell: () => cell,
      },
    },
    registerLinkProvider: (p: ILinkProvider) => {
      provider = p;
      return { dispose() {} };
    },
    loadAddon(addon: { activate: (t: unknown) => void }) {
      addon.activate(term);
    },
  };
  enableTerminalLinks(term as unknown as Terminal);
  let links: ILink[] = [];
  provider?.provideLinks(1, (found) => {
    links = found ?? [];
  });
  return { links, element, handler: term.options.linkHandler };
}

const click = (init: Partial<MouseEvent> = {}) =>
  ({ ctrlKey: false, metaKey: false, ...init }) as MouseEvent;

beforeEach(() => openExternal.mockClear());

it("opens an address in the output on Ctrl+click only", () => {
  const { links, element } = fakeTerminal("Local: http://localhost:5173/ ok");
  expect(links.map((l) => l.text)).toEqual(["http://localhost:5173/"]);
  const [link] = links;
  link.hover?.(click(), link.text);
  expect(element.title).toBe("http://localhost:5173/\nCtrl+click to open");
  link.leave?.(click(), link.text);
  expect(element.title).toBe("");
  link.activate(click(), link.text);
  expect(openExternal).not.toHaveBeenCalled();
  link.activate(click({ ctrlKey: true }), link.text);
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(
    "http://localhost:5173/",
  );
});

it("does the same for a link a program printed", () => {
  const { handler } = fakeTerminal("PR #12");
  const range = { start: { x: 1, y: 1 }, end: { x: 6, y: 1 } };
  handler?.activate(click(), "https://example.com/12", range);
  expect(openExternal).not.toHaveBeenCalled();
  handler?.activate(click({ ctrlKey: true }), "https://example.com/12", range);
  expect(openExternal).toHaveBeenCalledOnce();
});
