import { expect, it } from "vitest";
import { folderName } from "./folderName.ts";

it("takes a path's last part, on either separator", () => {
  expect(folderName("/home/me/website")).toBe("website");
  expect(folderName("/home/me/website/")).toBe("website");
  expect(folderName("C:\\code\\website")).toBe("website");
  expect(folderName("/")).toBe("/");
});
