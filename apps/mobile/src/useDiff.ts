import type {
  HostDiff,
  HostDiffFile,
  ReviewCheckout,
} from "@ai-leash/core/host";
import {
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import type { DiffTool, OpenedFile } from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { whyTooOld } from "./access";
import { messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { useAnswer } from "./useAnswer";
import { type DiffScreenRef, replaceScreen } from "./useScreen";

/** A thread's checkout, or a project's main one. */
export type DiffOf = DiffScreenRef["diffOf"];

function useCheckout(of: DiffOf): ReviewCheckout {
  const threadId = "threadId" in of ? of.threadId : null;
  const projectRoot = "projectId" in of ? of.projectId : null;
  return useMemo(
    () => ({ threadId, projectRoot, checkoutPath: null }),
    [threadId, projectRoot],
  );
}

const SOURCE_KEY = "diff-source";

/** What a checkout is compared with: as last picked, for all of them. */
function storedSource(): DiffSourceKind {
  const stored = localStorage.getItem(SOURCE_KEY);
  return isDiffSourceKind(stored) ? stored : "uncommitted";
}

export function useDiffSource() {
  const [source, setSource] = useState(storedSource);
  return [
    source,
    (next: DiffSourceKind) => {
      localStorage.setItem(SOURCE_KEY, next);
      setSource(next);
    },
  ] as const;
}

/** Why this computer has no diffs for the phone. */
export const whyNoDiff = (computer: ComputerLink) =>
  whyTooOld(computer, "review", "see what changed") ?? undefined;

/** The files that changed in a checkout, read again with every connection and
 * whenever `version` is another. */
export function useDiff(
  { api }: ThreadHost,
  computer: ComputerLink,
  {
    of,
    source,
    version,
    isOn,
  }: { of: DiffOf; source: DiffSourceKind; version: string; isOn: boolean },
) {
  const { review } = api;
  const checkout = useCheckout(of);
  const [asked, setAsked] = useState(0);
  const ask = useCallback(() => {
    setAsked((n) => n + 1);
    const answer = review.getDiff(checkout, source);
    const isThere = () => setAsked((n) => n - 1);
    answer.then(isThere, isThere);
    return answer.then((diff) => ({ diff }));
  }, [review, checkout, source]);
  const canAsk =
    isOn &&
    computer.features !== null &&
    computer.phase === "connected" &&
    !whyNoDiff(computer);
  const { answer, error, reload } = useAnswer(
    JSON.stringify([checkout, source]),
    canAsk ? ask : null,
    version,
  );
  return {
    /** Undefined until it's known; null when git doesn't know the folder. */
    diff: answer?.diff,
    error,
    reload,
    isReloading: asked > 0,
  };
}

/** The Diff row of a thread's or a board's Tools, which are open while `isOn`. */
export function useDiffTool(
  host: ThreadHost,
  current: ComputerLink,
  of: DiffOf,
  isOn: boolean,
): DiffTool {
  const { diff } = useDiff(host, current, {
    of,
    source: storedSource(),
    version: "",
    isOn,
  });
  return {
    diff,
    cannotOpen: whyNoDiff(current),
    // In the sheet's place: Back is to what's under it.
    onOpen: () => replaceScreen({ diffOf: of }),
  };
}

type Files = Readonly<Record<string, OpenedFile>>;

/** The lines of the files that are open, read when they're opened and again once
 * they're others. */
export function useOpenedFiles(
  { api }: ThreadHost,
  {
    of,
    source,
    diff,
    openPaths,
    isOn,
  }: {
    of: DiffOf;
    source: DiffSourceKind;
    diff: HostDiff | null | undefined;
    openPaths: ReadonlySet<string>;
    isOn: boolean;
  },
) {
  const { review } = api;
  const checkout = useCheckout(of);
  const about = JSON.stringify([checkout, source]);
  const [read, setRead] = useState<{ about: string; files: Files }>({
    about,
    files: {},
  });
  // Which version of each was asked for last: any other's answer is late.
  const asked = useRef(new Map<string, string>());

  const load = useCallback(
    (file: HostDiffFile) => {
      const { path, version = "" } = file;
      const key = `${about} ${path}`;
      asked.current.set(key, version);
      const show = (change: (was: OpenedFile | undefined) => OpenedFile) => {
        if (asked.current.get(key) !== version) return;
        setRead((was) => {
          const files = was.about === about ? was.files : {};
          return { about, files: { ...files, [path]: change(files[path]) } };
        });
      };
      review.getFileDiff(checkout, source, file).then(
        (next) => show(() => ({ file: next, error: null })),
        (e) => show((was) => ({ file: was?.file, error: messageOf(e) })),
      );
    },
    [review, checkout, source, about],
  );

  useEffect(() => {
    // Asked again with the next connection.
    if (!isOn) return asked.current.clear();
    for (const file of diff?.files ?? []) {
      if (!openPaths.has(file.path) || file.isBinary || file.isTooLarge) {
        continue;
      }
      const last = asked.current.get(`${about} ${file.path}`);
      if (last !== (file.version ?? "")) load(file);
    }
  }, [isOn, diff, openPaths, about, load]);

  return {
    openedFile: (path: string): OpenedFile =>
      (read.about === about ? read.files[path] : undefined) ?? {
        file: undefined,
        error: null,
      },
    reloadFile: (path: string) => {
      const file = diff?.files.find((f) => f.path === path);
      if (file) load(file);
    },
  };
}
