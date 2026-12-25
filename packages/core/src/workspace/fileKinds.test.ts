import { describe, expect, it } from "vitest";
import { isBinaryFileError, isSvgFile, mediaTypeFor } from "./fileKinds.ts";

describe("mediaTypeFor", () => {
  it("finds images and PDFs by extension, any case", () => {
    expect(mediaTypeFor("/r/a.PNG")).toEqual({
      kind: "image",
      mime: "image/png",
    });
    expect(mediaTypeFor("/r/b.jpeg")?.mime).toBe("image/jpeg");
    expect(mediaTypeFor("C:\\r\\doc.pdf")?.kind).toBe("pdf");
  });

  it("leaves text and SVG to the editor", () => {
    expect(mediaTypeFor("/r/a.ts")).toBeNull();
    expect(mediaTypeFor("/r/logo.svg")).toBeNull();
    expect(mediaTypeFor("/r/.png")).toBeNull();
    expect(isSvgFile("/r/logo.SVG")).toBe(true);
  });
});

it("recognises the binary-file error", () => {
  expect(isBinaryFileError("binary file")).toBe(true);
  expect(isBinaryFileError(new Error("No such file"))).toBe(false);
});
