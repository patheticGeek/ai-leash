import { FileCode, FileImage, FileText, type LucideIcon } from "lucide-react";
import { languageForFile } from "../../lib/codeLanguages";
import { isSvgFile, mediaTypeFor } from "../../lib/fileKinds";

/** A file's icon — what its tab shows, and its row in the `@` file picker:
 * FileImage for an image (SVG included), FileCode for a file the editor
 * highlights as code (`lib/codeLanguages.ts`, the editor's own mapping),
 * FileText otherwise (prose: Markdown, plain text, PDFs). */
export function fileIcon(path: string): LucideIcon {
  if (mediaTypeFor(path)?.kind === "image" || isSvgFile(path)) {
    return FileImage;
  }
  const language = languageForFile(path)?.name;
  return language && language !== "Markdown" ? FileCode : FileText;
}
