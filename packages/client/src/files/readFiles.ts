import { everyPage, type HostClient } from "@ai-leash/core/host";
import type {
  ChangedFile,
  CheckoutRef,
  FileBytes,
  FolderEntry,
  HostMethods,
  HostTopics,
} from "@ai-leash/core/types";

type Host = HostClient<HostMethods, HostTopics>;

/** What's in a folder, by its path from the checkout on: "" is the checkout. */
export async function readFolder(
  host: Host,
  checkout: CheckoutRef,
  folder: string,
): Promise<FolderEntry[]> {
  const pages = await everyPage((cursor) =>
    host.request("files.list", {
      checkout,
      path: folder || undefined,
      cursor,
    }),
  );
  return pages.flatMap((page) => page.entries);
}

/** What git says of the files. Nothing outside a repository. */
export async function readChanges(
  host: Host,
  checkout: CheckoutRef,
): Promise<ChangedFile[]> {
  const pages = await everyPage((cursor) =>
    host.request("files.changes", { checkout, cursor }),
  );
  return pages.flatMap((page) => page.files);
}

export interface ReadBytesOptions {
  /** The version that's here already: if it's still that one, one piece is
   * read and it answers null. */
  have?: string;
  /** Aborted, nothing more is asked for, and it rejects. */
  signal?: AbortSignal;
  /** After each piece: how much is here, from 0 to 1, and of how many bytes. */
  onProgress?: (done: number, size: number) => void;
}

const decode = (data: string) =>
  Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

/** A file's bytes, all of the same version of it. Null: it's still `have`. */
export function readFileBytes(
  host: Host,
  checkout: CheckoutRef,
  path: string,
  options: ReadBytesOptions = {},
): Promise<{ bytes: Uint8Array; version: string } | null> {
  return readPieces(
    (offset) => host.request("files.bytes", { checkout, path, offset }),
    options,
  );
}

/** An attached image's bytes, by the attachment's id. */
export async function readAttachmentBytes(
  host: Host,
  id: string,
): Promise<Uint8Array> {
  const read = await readPieces(
    (offset) => host.request("attachments.bytes", { id, offset }),
    {},
  );
  // Only `have` makes it null.
  return read?.bytes ?? new Uint8Array();
}

/** What a host gives a piece at a time, put together. */
async function readPieces(
  ask: (offset: number) => Promise<FileBytes>,
  { have, signal, onProgress }: ReadBytesOptions,
): Promise<{ bytes: Uint8Array; version: string } | null> {
  const read = async (offset: number): Promise<FileBytes> => {
    signal?.throwIfAborted();
    const piece = await ask(offset);
    signal?.throwIfAborted();
    return piece;
  };
  for (;;) {
    let piece = await read(0);
    const { size, version } = piece;
    if (version === have) return null;
    const all = new Uint8Array(size);
    let length = 0;
    while (piece.version === version) {
      const bytes = decode(piece.data).subarray(0, size - length);
      all.set(bytes, length);
      length += bytes.length;
      onProgress?.(size > 0 ? length / size : 1, size);
      if (length >= size || bytes.length === 0) {
        return { bytes: all.subarray(0, length), version };
      }
      piece = await read(length);
    }
    // Written while it was read: once more.
  }
}
