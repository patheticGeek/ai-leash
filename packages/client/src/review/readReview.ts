import { everyPage, type HostClient } from "@ai-leash/core/host";
import type {
  CheckoutRef,
  HostMethods,
  HostTopics,
  ReviewFile,
  ReviewFiles,
  ReviewHunk,
  ReviewLines,
  ReviewSource,
} from "@ai-leash/core/types";
import { joinHunks } from "@ai-leash/core/workspace";

type Host = HostClient<HostMethods, HostTopics>;

/** The files that changed, without their lines. */
export async function readReviewFiles(
  host: Host,
  checkout: CheckoutRef,
  source: ReviewSource,
): Promise<ReviewFiles> {
  const pages = await everyPage((cursor) =>
    host.request("review.files", { checkout, source, cursor }),
  );
  return { ...pages[0], files: pages.flatMap((page) => page.files) };
}

/** One of those files' lines, all of the same version of it. */
export async function readReviewLines(
  host: Host,
  checkout: CheckoutRef,
  source: ReviewSource,
  { path, origPath, version }: ReviewFile,
): Promise<ReviewHunk[]> {
  let pages: ReviewLines[];
  do {
    pages = await everyPage((cursor) =>
      host.request("review.file", {
        checkout,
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
