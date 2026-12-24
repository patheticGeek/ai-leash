import { expect, it } from "vitest";
import type { WorkspaceTab } from "../../store";
import { tabFilePath } from "./tabFilePath";

const tab = (t: Partial<WorkspaceTab>): WorkspaceTab => ({
  id: "t",
  kind: "file",
  label: "Tab",
  ...t,
});

it("is a file tab's or a file preview's full path", () => {
  expect(tabFilePath(tab({ path: "/repo/src/a.ts" }), "/repo")).toBe(
    "/repo/src/a.ts",
  );
  const preview = tab({ kind: "preview", path: "mockups/login.html" });
  expect(tabFilePath(preview, "/repo")).toBe("/repo/mockups/login.html");
  expect(tabFilePath(preview, null)).toBe("mockups/login.html");
});

it("is nothing for a tab that shows no file", () => {
  expect(tabFilePath(tab({ kind: "preview" }), "/repo")).toBeUndefined();
  // An Action's `path` is its id.
  expect(
    tabFilePath(tab({ kind: "action", path: "dev" }), "/repo"),
  ).toBeUndefined();
});
