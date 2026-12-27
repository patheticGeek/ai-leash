import { HostCallError, type HostClient } from "@ai-leash/core/host";
import type { Attachment, HostMethods, HostTopics } from "@ai-leash/core/types";

type Host = Pick<HostClient<HostMethods, HostTopics>, "request">;

/** In base64, with what's around it, well under what a host takes in one
 * message (`MAX_MESSAGE_BYTES` in `crates/core/src/remote/server.rs`). */
const PIECE_BYTES = 512 * 1024;

/** A file on this device. */
export interface FileSource {
  name: string;
  /** In bytes. */
  size: number;
  /** From `start` up to `end`. */
  read: (start: number, end: number) => Promise<Uint8Array>;
}

/** A file picked or pasted in the page. */
export const fileSource = (file: File): FileSource => ({
  name: file.name || "pasted",
  size: file.size,
  read: async (start, end) =>
    new Uint8Array(await file.slice(start, end).arrayBuffer()),
});

/** Gives the host a file to go with a message. One piece after the other: the
 * next waits until the host has the last, so a slow network never has more than
 * one under way. The host forgets a file that isn't whole once this device has
 * no connection to it, so it's then sent from the start. */
export async function uploadFile(
  host: Host,
  file: FileSource,
  {
    signal,
    onProgress,
  }: { signal: AbortSignal; onProgress: (progress: number) => void },
): Promise<Attachment> {
  for (;;) {
    signal.throwIfAborted();
    onProgress(0);
    const { name, size } = file;
    const { uploadId } = await host.request("uploads.start", { name, size });
    try {
      for (let offset = 0; offset < size; offset += PIECE_BYTES) {
        signal.throwIfAborted();
        const end = Math.min(offset + PIECE_BYTES, size);
        const data = base64(await file.read(offset, end));
        await host.request("uploads.piece", { uploadId, offset, data });
        onProgress(end / size);
      }
      signal.throwIfAborted();
      const { attachment } = await host.request("uploads.finish", { uploadId });
      return attachment;
    } catch (error) {
      const isForgotten =
        error instanceof HostCallError && error.code === "not_found";
      if (isForgotten) continue;
      host.request("uploads.discard", { id: uploadId }).catch(() => {});
      throw error;
    }
  }
}

/** In parts: a call takes only so many arguments. */
function base64(bytes: Uint8Array): string {
  const PART = 0x8000;
  let text = "";
  for (let i = 0; i < bytes.length; i += PART) {
    text += String.fromCharCode(...bytes.subarray(i, i + PART));
  }
  return btoa(text);
}
