import { describe, expect, it } from "vitest";
import { type PageTrail, pageUrl, visit } from "./pageTrail";

const page = (url: string) => ({ url, path: url });
const urls = (trail: PageTrail) => trail.pages.map((p) => p.url);

describe("visit", () => {
  it("adds each new page after the one shown", () => {
    const trail = visit(visit(undefined, page("/a")), page("/b"));
    expect(trail).toEqual({ pages: [page("/a"), page("/b")], at: 1 });
  });

  it("stays put when the page shown loads again", () => {
    const trail = { pages: [page("/a"), page("/b")], at: 0 };
    expect(visit(trail, page("/a"))).toEqual(trail);
  });

  it("drops what was ahead when going somewhere new", () => {
    const trail = { pages: [page("/a"), page("/b"), page("/c")], at: 0 };
    const next = visit(trail, page("/d"));
    expect(urls(next)).toEqual(["/a", "/d"]);
    expect(next.at).toBe(1);
  });

  it("forgets the oldest pages", () => {
    let trail: PageTrail | undefined;
    for (let i = 0; i < 60; i++) trail = visit(trail, page(`/${i}`));
    expect(trail?.pages).toHaveLength(50);
    expect(trail?.pages[trail.at].url).toBe("/59");
  });
});

it("escapes a file's path, but not its folders", () => {
  expect(pageUrl("/my docs/a#1.html")).toBe("/my%20docs/a%231.html");
});
