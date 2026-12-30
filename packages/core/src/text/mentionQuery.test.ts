import { describe, expect, it } from "vitest";
import { isFileQuery, tabsForQuery } from "./mentionQuery.ts";
import { threadsForQuery } from "./threadSource.ts";

const terminals = [{ name: "pnpm dev" }, { name: "Test" }];
const names = (query: string) =>
  tabsForQuery("terminal", query, terminals).map((t) => t.name);

describe("tabsForQuery", () => {
  it("lists them all for nothing typed, and for their kind's name", () => {
    for (const query of ["", "term", "terminal", "terminal:"]) {
      expect(names(query)).toEqual(["pnpm dev", "Test"]);
    }
  });

  it("matches their names, with or without the prefix", () => {
    expect(names("dev")).toEqual(["pnpm dev"]);
    expect(names("terminal:tes")).toEqual(["Test"]);
  });

  it("lists none for a query of another kind", () => {
    expect(names("browser:")).toEqual([]);
    expect(names("thread:")).toEqual([]);
    expect(tabsForQuery("browser", "terminal:", terminals)).toEqual([]);
  });
});

describe("a tab's query", () => {
  it("searches no files and lists no threads", () => {
    const thread = { isBoard: false, title: "terminal: browser:" };
    for (const query of ["terminal:", "browser:x"]) {
      expect(isFileQuery(query)).toBe(false);
      expect(threadsForQuery(query, [thread])).toEqual([]);
    }
    expect(isFileQuery("term")).toBe(true);
  });
});
