import type { FileSource } from "@ai-leash/core/host";

/** A file picked or pasted in the page, for `ComposeApi.attach`. */
export const fileSource = (file: File): FileSource => ({
  name: file.name || "pasted",
  size: file.size,
  read: async (start, end) =>
    new Uint8Array(await file.slice(start, end).arrayBuffer()),
});
