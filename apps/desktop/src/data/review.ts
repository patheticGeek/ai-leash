import { everyPage } from "@ai-leash/core/host";
import type { ImportedComment } from "@ai-leash/core/host-local";
import type {
  AddCommentParams,
  ReviewComment,
  ReviewFile,
  ReviewFiles,
  ReviewHunk,
  ReviewLines,
} from "@ai-leash/core/types";
import { type DiffSourceKind, joinHunks } from "@ai-leash/core/workspace";
import type { DiffHunks } from "@ai-leash/ui/panels";
import {
  queryOptions,
  skipToken,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { host } from "../lib/host";
import { LS_KEYS } from "../lib/localStorageKeys";
import { queryClient } from "../lib/queryClient";
import { localStorageJson } from "../store/localStorageJson";
import type { ShownCheckout } from "./checkouts";
import { qk } from "./keys";
import { threadMade } from "./threads";

// What changed in a checkout, and the comments left on it for a thread's agent.

/** The files that changed, without their lines. */
export const reviewFilesQuery = (
  { ref, path }: ShownCheckout,
  source: DiffSourceKind,
) =>
  queryOptions<ReviewFiles>({
    queryKey: qk.reviewFiles(path, source),
    queryFn: async () => {
      const pages = await everyPage((cursor) =>
        host.request("review.files", { checkout: ref, source, cursor }),
      );
      return { ...pages[0], files: pages.flatMap((page) => page.files) };
    },
  });

async function readLines(
  { ref }: ShownCheckout,
  source: DiffSourceKind,
  { path, origPath, version }: ReviewFile,
): Promise<ReviewHunk[]> {
  let pages: ReviewLines[];
  do {
    pages = await everyPage((cursor) =>
      host.request("review.file", {
        checkout: ref,
        source,
        path,
        origPath,
        version,
        cursor,
      }),
    );
    // Written while it was read: once more.
  } while (pages.some(({ file }) => file.version !== pages[0]?.file.version));
  return joinHunks(pages.map((page) => page.hunks));
}

// What a file's lines were in the version read last, to show until the next
// one's are there.
function linesBefore(
  checkoutPath: string,
  source: DiffSourceKind,
  path: string,
): ReviewHunk[] | undefined {
  const queries = queryClient.getQueryCache().findAll({
    queryKey: qk.reviewLines(checkoutPath, source, path),
  });
  const at = (query: (typeof queries)[number]) => query.state.dataUpdatedAt;
  const last = queries.sort((a, b) => at(b) - at(a))[0];
  return last?.state.data as ReviewHunk[] | undefined;
}

/** The lines of the files that are open, by file. */
export function useReviewLines(
  checkout: ShownCheckout,
  source: DiffSourceKind,
  files: readonly ReviewFile[],
): (file: ReviewFile) => DiffHunks {
  const read = files.filter((file) => !file.isBinary && !file.isTooLarge);
  const results = useQueries({
    queries: read.map((file) => ({
      queryKey: [
        ...qk.reviewLines(checkout.path, source, file.path),
        file.version,
      ],
      queryFn: () => readLines(checkout, source, file),
      placeholderData: () => linesBefore(checkout.path, source, file.path),
      // The file may have changed since the list of them was read.
      staleTime: 0,
    })),
  });
  return ({ path }) => {
    const result = results[read.findIndex((file) => file.path === path)];
    if (result?.data) return { status: "ready", hunks: result.data };
    if (!result?.isError) return { status: "pending" };
    const { error, refetch } = result;
    return { status: "error", error, onRetry: () => void refetch() };
  };
}

// ---- Comments ---------------------------------------------------------------

const NONE: ReviewComment[] = [];

function follow(threadId: string, onTold?: () => void): () => void {
  const set = (comments: ReviewComment[]) =>
    queryClient.setQueryData(qk.reviewComments(threadId), comments);
  return host.subscribe(
    "review_comments",
    { threadId },
    {
      onState: ({ comments }) => {
        set(comments);
        onTold?.();
      },
      onEvents: (events) => {
        for (const event of events) {
          if (event.type === "changed") set(event.comments);
        }
      },
      onError: (error) => {
        console.error(error);
        onTold?.();
      },
    },
  );
}

/** Follows a thread's draft comments for as long as its message box is there,
 * for all that shows them (`useReviewComments`). */
export function useFollowedReview(threadId: string | null): void {
  useEffect(() => {
    if (threadId === null) return;
    let isOver = false;
    let stop = () => {};
    // The host may still be starting it.
    threadMade(threadId).then(
      () => {
        if (!isOver) stop = follow(threadId);
      },
      () => {},
    );
    return () => {
      isOver = true;
      stop();
    };
  }, [threadId]);
}

/** A thread's draft comments, in the order they were left. */
export function useReviewComments(threadId: string | null): ReviewComment[] {
  const { data } = useQuery<ReviewComment[]>({
    queryKey: qk.reviewComments(threadId ?? ""),
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
  });
  return data ?? NONE;
}

/** The same, with their lines where they are in the files right now. */
export async function readReviewComments(
  threadId: string,
): Promise<ReviewComment[]> {
  await new Promise<void>((resolve) => {
    const stop = follow(threadId, () => {
      resolve();
      queueMicrotask(() => stop());
    });
  });
  return queryClient.getQueryData(qk.reviewComments(threadId)) ?? NONE;
}

/** Leaves a comment. Rejects if it can't be kept. */
export async function addReviewComment(
  comment: Omit<AddCommentParams, "commentId">,
): Promise<void> {
  const commentId = crypto.randomUUID();
  await host.request("review.add_comment", { ...comment, commentId });
}

export async function editReviewComment(
  threadId: string,
  commentId: string,
  body: string,
): Promise<void> {
  await host.request("review.edit_comment", { threadId, commentId, body });
}

export async function deleteReviewComment(
  threadId: string,
  commentId: string,
): Promise<void> {
  const params = { threadId, commentIds: [commentId] };
  await host.request("review.delete_comments", params);
}

// A comment as it was kept up to 0.2. Null for what isn't one: with it the host
// would take none of the others.
function oldComment(threadId: string, kept: unknown): ImportedComment | null {
  if (typeof kept !== "object" || kept === null) return null;
  const { id, path, snippet, body, startLine, endLine, createdAt, isRemoved } =
    kept as Record<string, unknown>;
  const isLine = (n: unknown): n is number =>
    Number.isInteger(n) && (n as number) > 0 && (n as number) < 2 ** 32;
  if (
    typeof id !== "string" ||
    typeof path !== "string" ||
    typeof snippet !== "string" ||
    typeof body !== "string" ||
    !isLine(startLine) ||
    !isLine(endLine) ||
    !Number.isSafeInteger(createdAt)
  ) {
    return null;
  }
  return {
    threadId,
    id,
    path,
    startLine,
    endLine,
    snippet,
    body,
    isRemoved: isRemoved === true || undefined,
    createdAtMs: createdAt as number,
  };
}

/** Hands over the comments this window kept itself, up to 0.2. */
export async function importOldReviewComments(): Promise<void> {
  const old = localStorageJson.read<unknown>(LS_KEYS.oldReviewComments, null);
  if (old && typeof old === "object" && !Array.isArray(old)) {
    const comments = Object.entries(old)
      .flatMap(([threadId, kept]) =>
        Array.isArray(kept) ? kept.map((it) => oldComment(threadId, it)) : [],
      )
      .filter((comment) => comment !== null);
    if (comments.length > 0) {
      await host.request("review.import_comments", { comments });
    }
  }
  localStorage.removeItem(LS_KEYS.oldReviewComments);
}
