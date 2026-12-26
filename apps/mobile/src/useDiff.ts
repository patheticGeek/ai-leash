import { readReviewFiles, readReviewLines } from "@ai-leash/client/review";
import { supports } from "@ai-leash/core/remote";
import type { CheckoutRef, ReviewFile, ReviewHunk } from "@ai-leash/core/types";
import {
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import type { DiffTool } from "@ai-leash/ui/mobile";
import type { DiffHunks } from "@ai-leash/ui/panels";
import { useCallback, useEffect, useRef, useState } from "react";
import { whyTooOld } from "./access";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import { useCheckoutChanges, useCheckoutRef } from "./useCheckout";
import { useRead } from "./useRead";
import { type CheckoutOf, replaceScreen } from "./useScreen";

export type DiffOf = CheckoutOf;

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
  whyTooOld(computer, "review.files", "see what changed") ?? undefined;

/** The files that changed in a checkout, read again with every connection and
 * whenever something in it may have changed. */
export function useDiff(
  computer: ComputerHost,
  current: ComputerLink,
  { of, source, isOn }: { of: DiffOf; source: DiffSourceKind; isOn: boolean },
) {
  const { host } = computer;
  const scope = JSON.stringify([of, source]);
  const canAsk =
    isOn &&
    current.phase === "connected" &&
    supports(current, "review.files") &&
    current.methods !== null;
  const version = useCheckoutChanges(computer, current, of, canAsk);
  const checkout = useCheckoutRef(of);
  const read = useCallback(
    () => readReviewFiles(host, checkout, source),
    [host, checkout, source],
  );
  const { value, ...list } = useRead(scope, canAsk ? read : null, version);
  return {
    /** Undefined until it's known. */
    diff: value,
    ...list,
  };
}

/** The Diff row of a thread's or a board's Tools, which are open while `isOn`. */
export function useDiffTool(
  computer: ComputerHost,
  current: ComputerLink,
  of: DiffOf,
  isOn: boolean,
): DiffTool {
  const { diff } = useDiff(computer, current, {
    of,
    source: storedSource(),
    isOn,
  });
  return {
    diff,
    cannotOpen: whyNoDiff(current),
    // In the sheet's place: Back is to what's under it.
    onOpen: () => replaceScreen({ diffOf: of }),
  };
}

interface Lines {
  /** Of what and compared with what. */
  scope: string;
  hunks?: ReviewHunk[];
  error?: string;
}

/** The lines of the files that are open, read when they're opened and again once
 * they're others. `tries`: all of them anew with another one. */
export function useOpenedFiles(
  { host }: ComputerHost,
  {
    of,
    source,
    files,
    openPaths,
    tries,
    isOn,
  }: {
    of: CheckoutRef;
    source: DiffSourceKind;
    files: readonly ReviewFile[] | undefined;
    openPaths: ReadonlySet<string>;
    tries: number;
    isOn: boolean;
  },
): (file: ReviewFile) => DiffHunks {
  const scope = JSON.stringify([of, source]);
  const [lines, setLines] = useState<ReadonlyMap<string, Lines>>(new Map());
  // Which version of each was asked for last: any other's answer is late.
  const asked = useRef(new Map<string, string>());

  useEffect(() => {
    // Asked again with the next connection.
    if (!isOn) return asked.current.clear();
    for (const file of files ?? []) {
      const { path } = file;
      if (!openPaths.has(path) || file.isBinary || file.isTooLarge) continue;
      const key = `${scope} ${file.version} ${tries}`;
      if (asked.current.get(path) === key) continue;
      asked.current.set(path, key);
      const keep = (next: (was: Lines | undefined) => Lines) => {
        if (asked.current.get(path) !== key) return;
        setLines((all) => new Map(all).set(path, next(all.get(path))));
      };
      readReviewLines(host, of, source, file).then(
        (hunks) => keep(() => ({ scope, hunks })),
        (e) => {
          const error = explain(e);
          // What was there stays.
          keep((was) => ({
            scope,
            hunks: was?.scope === scope ? was.hunks : undefined,
            error,
          }));
        },
      );
    }
  });

  return ({ path }) => {
    const known = lines.get(path);
    if (known?.scope !== scope) return { status: "pending" };
    if (known.hunks) return { status: "ready", hunks: known.hunks };
    return {
      status: "error",
      error: known.error,
      onRetry: () => {
        asked.current.delete(path);
        setLines((all) => {
          const rest = new Map(all);
          rest.delete(path);
          return rest;
        });
      },
    };
  };
}
