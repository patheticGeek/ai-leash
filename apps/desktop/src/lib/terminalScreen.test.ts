import { Terminal } from "@xterm/xterm";
import { expect, it } from "vitest";
import { terminalScreen } from "./terminalScreen";

const SCROLLBACK = 100;

function open() {
  const term = new Terminal({ cols: 20, rows: 4, scrollback: SCROLLBACK });
  const screen = terminalScreen(term);
  return {
    screen,
    say: (text: string) =>
      new Promise<void>((resolve) => term.write(text, resolve)),
    read: () => screen.read(SCROLLBACK),
  };
}

it("tells what came since its beginning was missing from the rest", async () => {
  const { screen, say, read } = open();
  await say("old\r\n$ ");
  expect(read()).toEqual({ text: "old\r\n$ " });
  screen.markRest();
  await say("ls\r\na\r\nb\r\nc\r\n$ ");
  const rest = "$ ls\r\na\r\nb\r\nc\r\n$ ";
  expect(read()).toEqual({ text: `old\r\n${rest}`, rest });
  // Another shell, which it shows from the start.
  screen.startOver();
  expect(read().rest).toBeUndefined();
});

it("is all there is once it was cleared", async () => {
  const { screen, say, read } = open();
  await say("old\r\n$ ");
  screen.markRest();
  await say("clear\r\n\x1b[H\x1b[2J\x1b[3J$ ");
  expect(read().rest).toBeUndefined();
});

it("waits for a full-screen program to end", async () => {
  const { screen, say, read } = open();
  await say("$ vim\r\n\x1b[?1049h~\r\n~");
  screen.markRest();
  await say("text");
  expect(read().rest).toBe("");
  await say("\x1b[?1049l$ ls\r\n$ ");
  expect(read().rest).toBe("$ ls\r\n$ ");
});
