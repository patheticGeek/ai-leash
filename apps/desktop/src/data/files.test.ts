import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, request } from "../lib/fakeHost";

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { folderQuery, readText } = await import("./files");
const { queryClient } = await import("../lib/queryClient");

const checkout = { projectId: "p" };
const page = (n: number, version: string, text: string) => ({
  page: n,
  pageCount: 2,
  version,
  text,
});

beforeEach(() => {
  queryClient.clear();
  request.mockReset();
});

describe("a file's text", () => {
  it("is all its pages", async () => {
    request
      .mockResolvedValueOnce(page(0, "1", "a\n"))
      .mockResolvedValueOnce(page(1, "1", "b"));
    const read = await readText(checkout, "a.ts");
    expect(read).toMatchObject({ text: "a\nb", version: "1" });
    expect(read?.isStale).toBeUndefined();
    const pages = askedFor("files.text");
    expect(pages).toEqual(
      [0, 1].map((page) => ({ checkout, path: "a.ts", page })),
    );
  });

  it("is read once and stale when it's written meanwhile", async () => {
    let version = 1;
    request.mockImplementation(async (_, params) => {
      const { page: n } = params as { page: number };
      return page(n, String(version++), n === 0 ? "a\n" : "B");
    });
    const read = await readText(checkout, "app.log");
    // It's no version there is, so it can't be saved as one.
    expect(read).toMatchObject({ text: "a\nB", version: "1", isStale: true });
    expect(askedFor("files.text")).toHaveLength(2);
  });

  it("ends with the file when that becomes shorter meanwhile", async () => {
    request
      .mockResolvedValueOnce({ ...page(0, "1", "a\n"), pageCount: 3 })
      .mockResolvedValueOnce({ ...page(0, "2", "A"), pageCount: 1 });
    const read = await readText(checkout, "a.ts");
    expect(read).toMatchObject({ text: "a\n", version: "1", isStale: true });
    expect(askedFor("files.text")).toHaveLength(2);
  });

  it("isn't there for one that isn't text, or is cut", async () => {
    const only = { ...page(0, "1", ""), pageCount: 1 };
    request.mockResolvedValueOnce({ ...only, pageCount: 0, isNotText: true });
    expect(await readText(checkout, "a.bin")).toBeNull();
    // An editor would save it like that.
    request.mockResolvedValueOnce({ ...only, isCut: true });
    await expect(readText(checkout, "a.min.js")).rejects.toThrow("too long");
  });
});

it("a folder has the entries of every page", async () => {
  request
    .mockResolvedValueOnce({ entries: [{ name: "a" }], nextCursor: "1" })
    .mockResolvedValueOnce({ entries: [{ name: "b" }] });
  const shown = { ref: checkout, path: "/p" };
  const entries = await queryClient.fetchQuery(folderQuery(shown, "src"));
  expect(entries).toEqual([{ name: "a" }, { name: "b" }]);
  expect(askedFor("files.list")).toEqual([
    { checkout, path: "src" },
    { checkout, path: "src", cursor: "1" },
  ]);
});
