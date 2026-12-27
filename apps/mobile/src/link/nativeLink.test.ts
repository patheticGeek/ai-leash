import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, expect, it } from "vitest";
import { createNativeLink } from "./nativeLink";

afterEach(clearMocks);

const base64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));

/** The plugin, with what comes of taking a photo. */
function plugin(taken: object, photo = new Uint8Array()) {
  const calls: string[] = [];
  mockIPC((command, args) => {
    const name = command.replace("plugin:host-link|", "");
    if (name.endsWith("_photo")) calls.push(name);
    if (name === "take_photo") return taken;
    if (name === "read_photo") {
      const { start, end } = args as { start: number; end: number };
      if (end > photo.length) throw "Not in the photo";
      return { data: base64(photo.slice(start, end)) };
    }
    if (name === "get_state") return { computers: [], adding: null };
  });
  return calls;
}

it("reads a photo in pieces, then has it removed", async () => {
  const photo = Uint8Array.from({ length: 1_200_000 }, (_, i) => i % 251);
  const calls = plugin({ name: "photo-1.jpg", size: photo.length }, photo);
  const file = (await createNativeLink().takePhoto()) as File;
  expect([file.name, file.type]).toEqual(["photo-1.jpg", "image/jpeg"]);
  const read = new Uint8Array(await file.arrayBuffer());
  expect(read.length).toBe(photo.length);
  expect(read.every((b, i) => b === photo[i])).toBe(true);
  expect(calls).toEqual([
    "take_photo",
    ...Array(3).fill("read_photo"),
    "discard_photo",
  ]);
});

it("removes a photo it couldn't read", async () => {
  const calls = plugin({ name: "photo-1.jpg", size: 5 });
  await expect(createNativeLink().takePhoto()).rejects.toBeDefined();
  expect(calls.at(-1)).toBe("discard_photo");
});

it("says when the user took none", async () => {
  const calls = plugin({});
  expect(await createNativeLink().takePhoto()).toBeNull();
  expect(calls).toEqual(["take_photo"]);
});
