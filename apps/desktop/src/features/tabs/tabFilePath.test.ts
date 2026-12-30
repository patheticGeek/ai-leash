import { expect, it } from "vitest";
import type { WorkspaceTab } from "../../store";
import { tabFilePath } from "./tabFilePath";

const tab = (t: Partial<WorkspaceTab>): WorkspaceTab => ({
  id: "t",
  kind: "file",
  label: "Tab",
  ...t,
});

it("is a file tab's or an HTML page's path in the project", () => {
  expect(tabFilePath(tab({ path: "/repo/src/a.ts" }), "/repo")).toBe(
    "src/a.ts",
  );
  const page = tab({ kind: "browser", path: "mockups/login.html" });
  expect(tabFilePath(page, "/repo")).toBe("mockups/login.html");
  expect(tabFilePath(page, null)).toBe("mockups/login.html");
});

it("is the full path of a file outside the project", () => {
  expect(tabFilePath(tab({ path: "/repo-2/a.ts" }), "/repo")).toBe(
    "/repo-2/a.ts",
  );
  expect(tabFilePath(tab({ path: "../notes.md" }), "/work/repo")).toBe(
    "/work/notes.md",
  );
});

it("is nothing for a tab that shows no file", () => {
  expect(tabFilePath(tab({ kind: "browser" }), "/repo")).toBeUndefined();
  // An Action's `path` is its id.
  expect(
    tabFilePath(tab({ kind: "action", path: "dev" }), "/repo"),
  ).toBeUndefined();
});
