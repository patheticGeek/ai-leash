import { expect, it } from "vitest";
import { createFakeHost } from "../testing";
import { readAttachmentBytes, readFileBytes, readFolder } from "./index";

const checkout = { threadId: "t" };

it("puts the pages of a folder together", async () => {
  const host = createFakeHost({
    "files.list": ({ cursor }) =>
      cursor
        ? { entries: [{ name: "b" }] }
        : { entries: [{ name: "a" }], nextCursor: "2" },
  });
  const entries = await readFolder(host, checkout, "src");
  expect(entries.map((e) => e.name)).toEqual(["a", "b"]);
  expect(host.askedFor("files.list")[0].path).toBe("src");
});

it("reads a file's pieces again if it's written meanwhile", async () => {
  let version = "1";
  const host = createFakeHost({
    "files.bytes": ({ offset = 0 }) => {
      const piece = { data: btoa("abcd".slice(offset, offset + 2)), size: 4 };
      const read = { ...piece, version };
      version = "2";
      return read;
    },
  });
  const done: number[] = [];
  const bytes = await readFileBytes(host, checkout, "a.png", {
    onProgress: (part) => done.push(part),
  });
  expect(new TextDecoder().decode(bytes?.bytes)).toBe("abcd");
  expect(done).toEqual([0.5, 0.5, 1]);
  const have = bytes?.version;
  expect(await readFileBytes(host, checkout, "a.png", { have })).toBeNull();
});

it("asks for nothing more once it's stopped", async () => {
  const stop = new AbortController();
  const host = createFakeHost({
    "files.bytes": () => ({ data: btoa("ab"), size: 4, version: "1" }),
  });
  const read = readFileBytes(host, checkout, "a.png", {
    signal: stop.signal,
    onProgress: () => stop.abort(),
  });
  await expect(read).rejects.toThrow();
  expect(host.askedFor("files.bytes")).toHaveLength(1);
});

it("puts the pieces of an attached image together", async () => {
  const host = createFakeHost({
    "attachments.bytes": ({ offset = 0 }) => ({
      data: btoa("abcd".slice(offset, offset + 3)),
      size: 4,
      version: "1",
    }),
  });
  const bytes = await readAttachmentBytes(host, "a1");
  expect(new TextDecoder().decode(bytes)).toBe("abcd");
  expect(host.askedFor("attachments.bytes").map((p) => p.offset)).toEqual([
    0, 3,
  ]);
});
