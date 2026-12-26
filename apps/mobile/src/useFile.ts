import { readFileBytes } from "@ai-leash/client/files";
import type { FileText } from "@ai-leash/core/types";
import { isSvgFile, mediaTypeFor } from "@ai-leash/core/workspace";
import type { FileContent } from "@ai-leash/ui/mobile";
import { isMarkdownFile } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useRef, useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import { useCheckoutRef } from "./useCheckout";
import { useRead } from "./useRead";
import type { CheckoutOf } from "./useScreen";

type At = { page: number } | { line: number };

/** `not_allowed`: git ignores it, and this phone can only read. */
const failed = (error: string, code: string | undefined): FileContent =>
  code === "not_allowed"
    ? { status: "locked", why: error }
    : { status: "error", error };

/** What's in a file, read again whenever `version` is another. `level`: what this
 * phone may do, which some files depend on. `isOn`: it can be asked for. */
export function useFile(
  computer: ComputerHost,
  {
    of,
    path,
    startLine,
    level,
    version,
    isOn,
  }: {
    of: CheckoutOf;
    path: string;
    startLine: number | undefined;
    level: ComputerLink["access"]["level"];
    version: number;
    isOn: boolean;
  },
) {
  const isSvg = isSvgFile(path);
  const hasPreview = isSvg || isMarkdownFile(path);
  // Opened for some of its lines, those are what to show.
  const [mode, setMode] = useState<"preview" | "source">(
    startLine === undefined ? "preview" : "source",
  );
  const isDrawing = isSvg && mode === "preview";
  const media = isDrawing
    ? { kind: "image" as const, mime: "image/svg+xml" }
    : mediaTypeFor(path);

  const { host } = computer;
  const checkout = useCheckoutRef(of);
  const [at, setAt] = useState<At | undefined>(
    startLine === undefined ? undefined : { line: startLine },
  );
  const read = useCallback(
    (): Promise<FileText> =>
      host.request("files.text", { checkout, path, ...at }),
    [host, checkout, path, at],
  );
  const text = useRead(
    JSON.stringify([checkout, path, at, level]),
    isOn && !media ? read : null,
    version,
  );
  const bytes = useBytes(computer, {
    of,
    path,
    mime: media?.mime ?? null,
    level,
    version,
    isOn,
  });

  let content: FileContent = { status: "loading" };
  if (media) {
    if (bytes.url && bytes.bytes) {
      const { bytes: all, url } = bytes;
      content = { status: media.kind, bytes: all, url };
    } else if (bytes.error !== null) {
      content = failed(bytes.error, bytes.code);
    } else {
      content = { status: "loading", progress: bytes.progress };
    }
  } else if (text.value) {
    content = { status: "text", text: text.value };
  } else if (text.error !== null) {
    content = failed(text.error, text.code);
  }
  return {
    content,
    onReload: media ? bytes.reload : text.reload,
    mode: hasPreview ? mode : null,
    onModeChange: setMode,
    onPageChange: (page: number) => setAt({ page }),
  };
}

interface Bytes {
  about: string;
  bytes?: Uint8Array;
  url?: string;
  progress?: { done: number; size: number };
  error: string | null;
  code?: string;
}

/** A picture's or a PDF's: `mime` null for a file that's neither. It stops
 * asking once it isn't looked at. */
function useBytes(
  { host }: ComputerHost,
  {
    of,
    path,
    mime,
    level,
    version,
    isOn,
  }: {
    of: CheckoutOf;
    path: string;
    mime: string | null;
    level: ComputerLink["access"]["level"];
    version: number;
    isOn: boolean;
  },
) {
  const checkout = useCheckoutRef(of);
  const about = JSON.stringify([checkout, path, mime, level]);
  const [read, setRead] = useState<Bytes>({ about, error: null });
  const [tries, setTries] = useState(0);
  // What's shown, so that it isn't all sent again while it's the same.
  const shown = useRef<{ about: string; version: string } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` and `version` ask again
  useEffect(() => {
    if (!isOn || mime === null) return;
    const stop = new AbortController();
    const show = (next: Omit<Bytes, "about">, isWhole = false) => {
      if (stop.signal.aborted) return;
      // What there was stays until all of it is here again.
      setRead((was) =>
        !isWhole && was.about === about && was.url ? was : { about, ...next },
      );
    };
    show({ error: null });
    const have =
      shown.current?.about === about ? shown.current.version : undefined;
    readFileBytes(host, checkout, path, {
      have,
      signal: stop.signal,
      onProgress: (done, size) =>
        show({ progress: { done, size }, error: null }),
    }).then(
      (file) => {
        if (stop.signal.aborted || !file) return;
        const { bytes } = file;
        shown.current = { about, version: file.version };
        const blob = new Blob([bytes as BlobPart], { type: mime });
        show({ bytes, url: URL.createObjectURL(blob), error: null }, true);
      },
      (e) => {
        shown.current = null;
        const code = e?.code;
        show({ error: explain(e), code }, true);
      },
    );
    return () => stop.abort();
  }, [host, checkout, path, mime, about, isOn, tries, version]);

  const { url } = read;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  const now: Bytes = read.about === about ? read : { about, error: null };
  return {
    ...now,
    reload: () => {
      shown.current = null;
      setTries((n) => n + 1);
    },
  };
}
