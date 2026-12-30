import { mediaTypeFor } from "@ai-leash/core/workspace";
import {
  BinaryFileView,
  type FileMedia,
  MediaFileView,
} from "@ai-leash/ui/panels";
import { useEffect, useState } from "react";

import { api } from "../../../lib/tauriApi";
import { useActiveCheckout } from "../../../lib/useActiveCheckout";
import { useAppStore } from "../../../store";

function useOpenExternally(path: string) {
  const checkout = useActiveCheckout();
  return () => {
    if (checkout) api.openFileExternally(checkout.ref, path).catch(() => {});
  };
}

/** An image or PDF file's tab: reads the file's bytes (confined to the
 * checkout, like the editor's reads) and shows them in
 * `MediaFileView`, reading them again when the file changes on disk (the open
 * file's `version`, bumped by `reloadChangedFiles`). */
export default function MediaFileTab({ path }: { path: string }) {
  const checkout = JSON.stringify(useActiveCheckout()?.ref);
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
    if (!checkout) return;
    api.readFileBytes(JSON.parse(checkout), path).then(
      (buffer) => {
        if (!isCurrent) return;
        const bytes = new Uint8Array(buffer);
        url = URL.createObjectURL(new Blob([bytes], { type: mime }));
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
  }, [checkout, path, mime, kind, version, attempt]);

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
