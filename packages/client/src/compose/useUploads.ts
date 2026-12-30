import type { HostClient } from "@ai-leash/core/host";
import type { Attachment, HostMethods, HostTopics } from "@ai-leash/core/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { type FileSource, uploadFile } from "./uploadFile";

export interface Upload {
  key: string;
  name: string;
  /** From 0 to 1. */
  progress: number;
}

/** Files on their way to the host, one at a time. One that's there goes to `onAttached`, and
 * one that didn't get there to `onError`. Whatever is still under way when the
 * component goes is called off. */
export function useUploads(
  host: HostClient<HostMethods, HostTopics>,
  {
    onAttached,
    onError,
  }: {
    onAttached: (attachment: Attachment) => void;
    onError: (message: string) => void;
  },
) {
  const [uploads, setUploads] = useState<readonly Upload[]>([]);
  const running = useRef(new Map<string, AbortController>());
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const callbacks = useRef({ onAttached, onError });
  useEffect(() => {
    callbacks.current = { onAttached, onError };
  });
  useEffect(() => {
    const all = running.current;
    return () => {
      for (const controller of all.values()) controller.abort();
      all.clear();
    };
  }, []);

  const attach = useCallback(
    (files: readonly FileSource[]) => {
      for (const file of files) {
        const key = Math.random().toString(36).slice(2);
        const controller = new AbortController();
        running.current.set(key, controller);
        const { signal } = controller;
        setUploads((all) => [...all, { key, name: file.name, progress: 0 }]);
        const onProgress = (progress: number) =>
          setUploads((all) =>
            all.map((u) => (u.key === key ? { ...u, progress } : u)),
          );
        const end = () => {
          running.current.delete(key);
          setUploads((all) => all.filter((u) => u.key !== key));
        };
        const sent = last.current.then(() =>
          uploadFile(host, file, { signal, onProgress }),
        );
        last.current = sent.catch(() => {});
        sent.then(
          (attachment) => {
            if (signal.aborted) {
              const { id } = attachment;
              host.request("uploads.discard", { id }).catch(() => {});
              return;
            }
            end();
            callbacks.current.onAttached(attachment);
          },
          (e: unknown) => {
            if (signal.aborted) return;
            end();
            const why = e instanceof Error ? e.message : String(e);
            callbacks.current.onError(`Couldn't attach ${file.name}: ${why}`);
          },
        );
      }
    },
    [host],
  );

  const cancel = useCallback((key: string) => {
    running.current.get(key)?.abort();
    running.current.delete(key);
    setUploads((all) => all.filter((u) => u.key !== key));
  }, []);

  return { uploads, attach, cancel };
}
