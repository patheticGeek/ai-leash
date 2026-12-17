// How the side panel shows a file, by its name: images and PDFs in a viewer
// (`MediaFileTab`), everything else in the editor — which shows a "Binary
// file" state instead when the file turns out not to be text
// (`read_file_text`'s `BINARY_FILE_ERROR`). SVG is text: the editor gives it
// an image Preview beside its Source, like Markdown.

export type MediaKind = "image" | "pdf";

const MEDIA_TYPES: Record<string, { kind: MediaKind; mime: string }> = {
  png: { kind: "image", mime: "image/png" },
  jpg: { kind: "image", mime: "image/jpeg" },
  jpeg: { kind: "image", mime: "image/jpeg" },
  gif: { kind: "image", mime: "image/gif" },
  webp: { kind: "image", mime: "image/webp" },
  avif: { kind: "image", mime: "image/avif" },
  bmp: { kind: "image", mime: "image/bmp" },
  ico: { kind: "image", mime: "image/x-icon" },
  pdf: { kind: "pdf", mime: "application/pdf" },
};

function extensionOf(path: string): string {
  const name = path.slice(
    Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
  );
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** An image or PDF the side panel shows in a viewer, with its MIME type;
 * null for anything that opens in the editor. */
export function mediaTypeFor(
  path: string,
): { kind: MediaKind; mime: string } | null {
  return MEDIA_TYPES[extensionOf(path)] ?? null;
}

export function isSvgFile(path: string): boolean {
  return extensionOf(path) === "svg";
}

// `commands.rs`'s `BINARY_FILE_ERROR`.
const BINARY_FILE_ERROR = "binary file";

/** Whether `read_file_text` refused the file for not being text. */
export function isBinaryFileError(error: unknown): boolean {
  return String(error) === BINARY_FILE_ERROR;
}
