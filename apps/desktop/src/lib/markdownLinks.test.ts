import { describe, expect, it } from "vitest";
import {
  folderOf,
  isFileHref,
  parseLineAnchor,
  resolvePath,
  routeLink,
} from "./markdownLinks";

describe("isFileHref", () => {
  it.each([
    "docs/a.md",
    "./a.md",
    "../a.md",
    "a.md#L3",
    "/home/me/proj/a.md",
    "file:///home/me/proj/a.md",
    "FILE:///x",
    "C:\\proj\\a.md",
    "C:/proj/a.md",
  ])("%s is a file", (href) => expect(isFileHref(href)).toBe(true));

  it.each([
    "https://example.com/a.md",
    "http://localhost:3000",
    "mailto:a@b.c",
    "leash://chat/1",
    "#heading",
    "?q=1",
    "//cdn.example.com/x.js",
    "",
  ])("%s is not", (href) => expect(isFileHref(href)).toBe(false));
});

describe("parseLineAnchor", () => {
  it("reads one line and ranges", () => {
    expect(parseLineAnchor("#L12")).toEqual({ startLine: 12, endLine: 12 });
    expect(parseLineAnchor("#L12-L20")).toEqual({ startLine: 12, endLine: 20 });
    expect(parseLineAnchor("#L12-20")).toEqual({ startLine: 12, endLine: 20 });
    expect(parseLineAnchor("#L20-L12")).toEqual({ startLine: 12, endLine: 20 });
  });

  it("ignores other anchors", () => {
    expect(parseLineAnchor("")).toBeUndefined();
    expect(parseLineAnchor("#usage")).toBeUndefined();
    expect(parseLineAnchor("#L0")).toBeUndefined();
    expect(parseLineAnchor("#L12x")).toBeUndefined();
  });
});

describe("resolvePath", () => {
  it("joins relative paths onto the base and folds dots", () => {
    expect(resolvePath("/p", "a/./b/../c.md")).toBe("/p/a/c.md");
    expect(resolvePath("/p/docs/", "../README.md")).toBe("/p/README.md");
    expect(resolvePath("/p", "../../../x")).toBe("/x");
  });

  it("keeps absolute paths", () => {
    expect(resolvePath("/p", "/q/a.md")).toBe("/q/a.md");
    expect(resolvePath("/p", "C:\\q\\a.md")).toBe("C:/q/a.md");
  });
});

describe("folderOf", () => {
  it("drops the file name", () => {
    expect(folderOf("/p/docs/a.md")).toBe("/p/docs");
    expect(folderOf("C:\\p\\a.md")).toBe("C:\\p");
    expect(folderOf("/a.md")).toBe("/");
    expect(folderOf("a.md")).toBe(".");
  });
});

describe("routeLink", () => {
  const chat = { base: "/p", root: "/p" };

  it("leaves external links alone", () => {
    expect(routeLink("https://x.dev", chat)).toEqual({ kind: "external" });
    expect(routeLink("mailto:a@b.c", chat)).toEqual({ kind: "external" });
    expect(routeLink("#top", chat)).toEqual({ kind: "external" });
  });

  it("opens files relative to the chat's checkout", () => {
    expect(routeLink("src/main.ts", chat)).toEqual({
      kind: "file",
      path: "/p/src/main.ts",
    });
    expect(routeLink("./a%20b.md", chat)).toEqual({
      kind: "file",
      path: "/p/a b.md",
    });
  });

  it("resolves against a Markdown file's own folder", () => {
    const doc = { base: "/p/docs/features", root: "/p" };
    expect(routeLink("../design-guide.md", doc)).toEqual({
      kind: "file",
      path: "/p/docs/design-guide.md",
    });
    // A relative base is taken from the checkout.
    expect(routeLink("b.md", { base: "docs", root: "/p" })).toEqual({
      kind: "file",
      path: "/p/docs/b.md",
    });
  });

  it("carries line anchors and drops other fragments and queries", () => {
    expect(routeLink("a.ts#L3-L9", chat)).toEqual({
      kind: "file",
      path: "/p/a.ts",
      lines: { startLine: 3, endLine: 9 },
    });
    expect(routeLink("a.md?plain=1#usage", chat)).toEqual({
      kind: "file",
      path: "/p/a.md",
    });
  });

  it("takes absolute paths and file:// URLs inside the checkout", () => {
    expect(routeLink("/p/a.png", chat)).toEqual({
      kind: "file",
      path: "/p/a.png",
    });
    expect(routeLink("file:///p/b.pdf", chat)).toEqual({
      kind: "file",
      path: "/p/b.pdf",
    });
    expect(routeLink("file://localhost/p/c.md#L2", chat)).toEqual({
      kind: "file",
      path: "/p/c.md",
      lines: { startLine: 2, endLine: 2 },
    });
  });

  it("opens HTML in the preview", () => {
    expect(routeLink("site/index.html", chat)).toEqual({
      kind: "preview",
      path: "/p/site/index.html",
    });
    expect(routeLink("file:///p/A.HTM", chat)).toEqual({
      kind: "preview",
      path: "/p/A.HTM",
    });
  });

  it("never opens paths outside the checkout", () => {
    expect(routeLink("../other/a.md", chat)).toEqual({
      kind: "outside",
      path: "/other/a.md",
    });
    expect(routeLink("/etc/passwd", chat)).toEqual({
      kind: "outside",
      path: "/etc/passwd",
    });
    // A sibling whose name starts with the root's isn't inside it.
    expect(routeLink("/p2/a.md", chat)).toEqual({
      kind: "outside",
      path: "/p2/a.md",
    });
    expect(routeLink("../x.html", chat)).toEqual({
      kind: "outside",
      path: "/x.html",
    });
  });

  it("handles Windows checkouts", () => {
    const win = { base: "C:\\p", root: "C:\\p" };
    expect(routeLink("src\\a.ts", win)).toEqual({
      kind: "file",
      path: "C:/p/src/a.ts",
    });
    expect(routeLink("file:///C:/p/a.md", win)).toEqual({
      kind: "file",
      path: "C:/p/a.md",
    });
    expect(routeLink("D:\\q\\a.md", win)).toEqual({
      kind: "outside",
      path: "D:/q/a.md",
    });
  });
});
