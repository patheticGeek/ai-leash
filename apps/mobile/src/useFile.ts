import type { FileText } from "@ai-leash/core/host";
import { isSvgFile, mediaTypeFor } from "@ai-leash/core/workspace";
import type { FileContent } from "@ai-leash/ui/mobile";
import { isMarkdownFile } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useState } from "react";
import { codeOf, messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { useAnswer } from "./useAnswer";
import { useCheckout } from "./useCheckout";
import type { CheckoutOf } from "./useScreen";

type At = { page: number } | { line: number };

/** Git ignores it, and this phone can only read: the computer says so. */
const isLocked = (code: string | undefined) => code === "not_allowed";

/** What's in a file, read again whenever `version` is another. `level`: what this
 * phone may do, which some files depend on. `isOn`: it can be asked for. */
export function useFile(
  host: ThreadHost,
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
    version: string;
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

  const { files } = host.api;
  const checkout = useCheckout(of);
  const [at, setAt] = useState<At | undefined>(
    startLine === undefined ? undefined : { line: startLine },
  );
  const ask = useCallback(
    () => files.readText(checkout, path, at),
    [files, checkout, path, at],
  );
  const text = useAnswer<FileText>(
    JSON.stringify([checkout, path, at, level]),
    isOn && !media ? ask : null,
    version,
  );
  const bytes = useBytes(host, {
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
      content = failed(bytes.error, bytes.errorCode);
    } else {
      content = { status: "loading", progress: bytes.progress };
    }
  } else if (text.answer) {
    content = { status: "text", text: text.answer };
  } else if (text.error !== null) {
    content = failed(text.error, text.errorCode);
  }
  return {
    content,
    onReload: media ? bytes.reload : text.reload,
    mode: hasPreview ? mode : null,
    onModeChange: setMode,
    onPageChange: (page: number) => setAt({ page }),
  };
}

const failed = (error: string, code: string | undefined): FileContent =>
  isLocked(code)
    ? { status: "locked", why: error }
    : { status: "error", error };

interface Bytes {
  about: string;
  bytes?: Uint8Array;
  url?: string;
  progress?: { done: number; size: number };
  error: string | null;
  errorCode?: string;
}

/** A picture's or a PDF's: `mime` null for a file that's neither. It stops
 * asking once it isn't looked at. */
function useBytes(
  { api }: ThreadHost,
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
    version: string;
    isOn: boolean;
  },
) {
  const { files } = api;
  const checkout = useCheckout(of);
  const about = JSON.stringify([checkout, path, mime, level]);
  const [read, setRead] = useState<Bytes>({ about, error: null });
  const [tries, setTries] = useState(0);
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
    files
      .readBytes(checkout, path, {
        signal: stop.signal,
        onProgress: (done, size) =>
          show({ progress: { done, size }, error: null }),
      })
      .then(
        (bytes) => {
          if (stop.signal.aborted) return;
          const blob = new Blob([bytes as BlobPart], { type: mime });
          show({ bytes, url: URL.createObjectURL(blob), error: null }, true);
        },
        (e) => show({ error: messageOf(e), errorCode: codeOf(e) }),
      );
    return () => stop.abort();
  }, [files, checkout, path, mime, about, isOn, tries, version]);

  const { url } = read;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  const now: Bytes = read.about === about ? read : { about, error: null };
  return { ...now, reload: () => setTries((n) => n + 1) };
}
