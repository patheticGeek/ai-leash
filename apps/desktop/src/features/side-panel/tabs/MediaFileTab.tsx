import { mediaTypeFor } from "@ai-leash/core/workspace";
import {
  BinaryFileView,
  type FileMedia,
  MediaFileView,
} from "@ai-leash/ui/panels";
import { useEffect, useState } from "react";
import { host, onDisk } from "../../../lib/hostApi";
import { api } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";

function useOpenExternally(path: string) {
  const threadId = useAppStore((s) => s.activeThreadId);
  return () => void api.openFileExternally(threadId, path).catch(() => {});
}

/** An image or PDF file's tab: reads the file's bytes (confined to the
 * checkout, like the editor's reads) and shows them in
 * `MediaFileView`, reading them again when the file changes on disk (the open
 * file's `version`, bumped by `reloadChangedFiles`). */
export default function MediaFileTab({ path }: { path: string }) {
  const threadId = useAppStore((s) => s.activeThreadId);
  const openExternally = useOpenExternally(path);
  const name = path.split(/[\\/]/).pop() ?? path;
  const version = useAppStore(
    (s) => s.openFiles.find((f) => f.path === path)?.version ?? 0,
  );
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<FileMedia>({ status: "loading" });
  const type = mediaTypeFor(path);
  const kind = type?.kind === "pdf" ? "pdf" : "image";
  const mime = type?.mime ?? "application/octet-stream";

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and `attempt` are re-read triggers
  useEffect(() => {
    let isCurrent = true;
    let url: string | null = null;
    host.files.readBytes({ ...onDisk(null), threadId }, path).then(
      (bytes) => {
        if (!isCurrent) return;
        url = URL.createObjectURL(
          new Blob([bytes as BlobPart], { type: mime }),
        );
        setLoaded({ status: "ready", kind, bytes, url });
      },
      (error: unknown) => {
        if (isCurrent) setLoaded({ status: "error", error });
      },
    );
    return () => {
      isCurrent = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [threadId, path, mime, kind, version, attempt]);

  return (
    <MediaFileView
      name={name}
      media={loaded}
      onRetry={() => {
        setLoaded({ status: "loading" });
        setAttempt((n) => n + 1);
      }}
      onOpenExternally={openExternally}
    />
  );
}

/** A file that's neither text nor an image or PDF. */
export function BinaryFileTab({ path }: { path: string }) {
  return <BinaryFileView onOpenExternally={useOpenExternally(path)} />;
}
