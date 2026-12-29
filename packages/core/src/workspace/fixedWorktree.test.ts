import { expect, it } from "vitest";
import { fixedWorktree } from "./fixedWorktree.ts";

it("lets a thread move between its turns", () => {
  expect(fixedWorktree({}, false)).toBeNull();
  expect(fixedWorktree({}, true)?.isForNow).toBe(true);
});

it("never lets a project thread or a side thread", () => {
  for (const isRunning of [false, true]) {
    const board = fixedWorktree({ isBoard: true }, isRunning);
    expect(board?.why).toMatch(/project's main checkout/);
    expect(board?.isForNow).toBe(false);
    const side = fixedWorktree({ mainThreadId: "t" }, isRunning);
    expect(side?.why).toMatch(/main thread/);
    expect(side?.isForNow).toBe(false);
  }
});
