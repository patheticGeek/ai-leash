import { mediaTypeFor } from "@ai-leash/core/workspace";
import { useAppStore } from "../../../store";
import FileEditorTab from "./FileEditorTab";
import MediaFileTab, { BinaryFileTab } from "./MediaFileTab";

/** A file tab: images and PDFs in their viewer, a binary file as a calm
 * "Binary file" state, everything else in the editor
 * (`fileKinds.ts` in `@ai-leash/core/workspace`). */
export default function FileTab({ path }: { path: string }) {
  const isBinary = useAppStore(
    (s) => s.openFiles.find((f) => f.path === path)?.kind === "binary",
  );
  if (mediaTypeFor(path)) return <MediaFileTab path={path} />;
  if (isBinary) return <BinaryFileTab path={path} />;
  return <FileEditorTab path={path} />;
}
