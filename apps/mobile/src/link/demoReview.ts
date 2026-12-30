// What changed in the demo's checkouts, and the comments the user leaves on
// it: theirs only, there's no one else to leave any. Made up, as all of the
// demo.

import type {
  CheckoutRef,
  ReviewComment,
  ReviewFile,
  ReviewHunk,
  ReviewSource,
} from "@ai-leash/core/types";
import { formatReview } from "@ai-leash/core/workspace";
import type { DemoDesk } from "./demoDesk";
import { type DemoGit, usesGit } from "./demoGit";
import { type DemoMethods, type DemoPart, notFound } from "./demoPart";

export type DemoFile = Pick<ReviewFile, "path" | "change" | "isBinary"> & {
  hunks: ReviewHunk[];
};

const CHECKOUT: DemoFile[] = [
  {
    path: "scripts/build.ts",
    change: "modified",
    hunks: [
      {
        header: "@@ -1,5 +1,7 @@",
        text: [
          ' import { build } from "./bundle";',
          '+import { resizePhotos } from "./photos";',
          " ",
          "+await resizePhotos({ width: 192 });",
          ' await build({ entry: "src/main.tsx", outDir: "dist" });',
          " ",
          ' console.log("Done");',
        ].join("\n"),
      },
    ],
  },
  {
    path: "scripts/photos.ts",
    change: "untracked",
    hunks: [
      {
        header: "@@ -0,0 +1,10 @@",
        text: [
          '+import { readdir } from "node:fs/promises";',
          '+import { join } from "node:path";',
          '+import sharp from "sharp";',
          "+",
          "+/** Copies of the products' photos, as wide as a sharp phone shows them. */",
          "+export async function resizePhotos({ width }: { width: number }) {",
          '+  for (const name of await readdir("photos")) {',
          '+    await sharp(join("photos", name)).resize({ width }).toFile(join("dist/photos", name));',
          "+  }",
          "+}",
        ].join("\n"),
      },
    ],
  },
  {
    path: "src/checkout/Item.tsx",
    change: "modified",
    hunks: [
      {
        header: "@@ -7,5 +7,14 @@ interface ItemProps {",
        text: [
          " ",
          " export function Item({ product }: ItemProps) {",
          "-  return <img src={product.photo} />;",
          "+  return (",
          "+    <img",
          "+      src={product.photo}",
          "+      alt={product.name}",
          '+      loading="lazy"',
          '+      decoding="async"',
          "+      width={96}",
          "+      height={96}",
          "+    />",
          "+  );",
          " }",
          " ",
        ].join("\n"),
      },
    ],
  },
  {
    path: "photos/mug.jpg",
    change: "modified",
    isBinary: true,
    hunks: [],
  },
];

const TESTS: DemoFile[] = [
  {
    path: "src/upload/upload.test.ts",
    change: "modified",
    hunks: [
      {
        header: '@@ -21,5 +21,5 @@ it("uploads several at once", async () => {',
        text: [
          "   drop(photos(3));",
          "-  await sleep(50);",
          "+  await waitFor(() => expect(files()).toHaveLength(3));",
          "   expect(progress()).toBe(1);",
          " });",
          " ",
        ].join("\n"),
      },
    ],
  },
];

/** By thread; any other's checkout is as it was committed. */
const FILES: Record<string, DemoFile[]> = {
  "demo-checkout": CHECKOUT,
  "demo-tests": TESTS,
};

const countOf = ({ hunks }: DemoFile, sign: "+" | "-") =>
  hunks
    .flatMap(({ text }) => text.split("\n"))
    .filter((line) => line.startsWith(sign)).length;

/** A checkout of the demo's, and what changed in it. */
export function placeOf(desk: DemoDesk, { threadId, projectId }: CheckoutRef) {
  const thread = threadId
    ? desk.threadOf(threadId)
    : desk.threads().find((t) => t.isBoard && t.projectId === projectId);
  const project = desk
    .projects()
    .find((p) => p.id === (threadId ? thread?.projectId : projectId));
  if (!project) throw notFound("That project is gone.");
  return {
    path: project.rootPath,
    isGit: usesGit(project.id),
    files: FILES[thread?.id ?? ""] ?? [],
  };
}

/** Its changes are `send`'s `threads.send` too, for the comments that go along
 * with a message. */
export function review(
  desk: DemoDesk,
  send: DemoMethods,
  git: DemoGit,
): DemoPart {
  const comments = new Map<string, ReviewComment[]>();
  const commentsOf = (threadId: string) => comments.get(threadId) ?? [];

  function setComments(threadId: string, next: ReviewComment[]) {
    comments.set(threadId, next);
    return {};
  }

  const cardOf = (file: DemoFile, source: ReviewSource): ReviewFile => {
    const { hunks: _, ...rest } = file;
    return {
      ...rest,
      additions: countOf(file, "+"),
      deletions: countOf(file, "-"),
      ...(source === "uncommitted" ? { staging: "unstaged" as const } : {}),
      version: "1",
    };
  };

  return {
    methods: {
      "review.files": ({ checkout, source }) => {
        const { isGit, files } = placeOf(desk, checkout);
        return {
          files: files.map((file) => cardOf(file, source)),
          ...(isGit ? {} : { isNotARepository: true }),
          ...(source === "branch" ? { base: "origin/main" } : {}),
        };
      },
      "review.file": ({ checkout, source, path }) => {
        const file = placeOf(desk, checkout).files.find((f) => f.path === path);
        if (!file) throw notFound("Nothing in it is different any more.");
        return { file: cardOf(file, source), hunks: file.hunks };
      },
      "review.add_comment": ({ threadId, commentId, ...comment }) => {
        const { startLine, endLine } = comment;
        return setComments(threadId, [
          ...commentsOf(threadId).filter((c) => c.id !== commentId),
          {
            id: commentId,
            ...comment,
            createdAtMs: Date.now(),
            anchor: { startLine, endLine },
          },
        ]);
      },
      "review.edit_comment": ({ threadId, commentId, body }) => {
        const left = commentsOf(threadId);
        if (!left.some((c) => c.id === commentId)) {
          throw notFound("That comment is gone.");
        }
        return setComments(
          threadId,
          left.map((c) => (c.id === commentId ? { ...c, body } : c)),
        );
      },
      "review.delete_comments": ({ threadId, commentIds }) =>
        setComments(
          threadId,
          commentsOf(threadId).filter((c) => !commentIds.includes(c.id)),
        ),
      "threads.send": ({ commentIds = [], ...message }) => {
        const write = send["threads.send"] as NonNullable<
          DemoMethods["threads.send"]
        >;
        if (commentIds.length === 0) return write(message);
        const { threadId, text } = message;
        const left = commentsOf(threadId);
        const going = left.filter((c) => commentIds.includes(c.id));
        if (going.length < commentIds.length) {
          throw notFound("Some of those comments are gone.");
        }
        const sent = write({ ...message, text: formatReview(going, text) });
        setComments(
          threadId,
          left.filter((c) => !commentIds.includes(c.id)),
        );
        return sent;
      },
    },
    topics: {
      review_comments: {
        state: ({ threadId }) => ({ comments: commentsOf(threadId) }),
        changes: ({ comments }) => [{ type: "changed", comments }],
      },
      checkout: {
        state: (checkout) => {
          const { path } = placeOf(desk, checkout);
          const place = git.placeOf(checkout);
          return place
            ? { path: place.path, branch: place.branch }
            : { path, isNotARepository: true };
        },
        changes: (now) => [{ type: "git", checkout: now }],
      },
    },
    forget: () => comments.clear(),
  };
}
