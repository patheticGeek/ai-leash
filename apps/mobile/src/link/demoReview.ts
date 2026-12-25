// What changed in the demo's checkouts, and the comments the user leaves on
// it: theirs only, there's no one else to leave any. Made up, as all of the
// demo.

import type {
  RemoteComment,
  RemoteDiffFile,
  RemoteHunk,
  RemoteTopic,
  ReviewMethods,
  TopicEvent,
} from "@ai-leash/core/remote";
import type { DemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type ReviewAnswers = {
  [M in keyof ReviewMethods]: (
    demo: ComputerLink,
    params: ReviewMethods[M]["params"],
  ) => ReviewMethods[M]["result"] | null;
};

export type DemoFile = Pick<RemoteDiffFile, "path" | "change" | "isBinary"> & {
  hunks: RemoteHunk[];
};

/** The one project of the demo's that uses git. */
const GIT_PROJECT = "demo-studio";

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

export type DemoReview = ReturnType<typeof createDemoReview>;

export function createDemoReview({
  writing,
  tell,
}: {
  writing: DemoWriting;
  tell: <T extends RemoteTopic>(topic: T, event: TopicEvent<T>) => void;
}) {
  const comments = new Map<string, RemoteComment[]>();
  const commentsOf = (threadId: string) => comments.get(threadId) ?? [];

  function setComments(threadId: string, next: RemoteComment[]) {
    comments.set(threadId, next);
    tell(`review:${threadId}`, { type: "comments_changed" });
    return {};
  }

  /** Null: it isn't there. */
  function placeOf(
    demo: ComputerLink,
    { threadId, projectId }: { threadId?: string; projectId?: string },
  ) {
    const thread = demo.threads.find((t) =>
      threadId ? t.id === threadId : t.isBoard && t.projectId === projectId,
    );
    const project = threadId ? thread?.projectId : projectId;
    if (!demo.projects.some((p) => p.id === project)) return null;
    return {
      isGit: project === GIT_PROJECT,
      threadId: thread?.id,
      files: FILES[threadId ?? ""] ?? [],
    };
  }

  const cardOf = (
    file: DemoFile,
    source: "uncommitted" | "branch",
  ): RemoteDiffFile => {
    const { hunks: _, ...rest } = file;
    return {
      ...rest,
      additions: countOf(file, "+"),
      deletions: countOf(file, "-"),
      ...(source === "uncommitted" ? { staging: "unstaged" as const } : {}),
      version: "1",
    };
  };

  const answers: ReviewAnswers = {
    "review.files": (demo, { source, ...checkout }) => {
      const place = placeOf(demo, checkout);
      if (!place) return null;
      const { isGit, files, threadId } = place;
      return {
        files: files.map((file) => cardOf(file, source)),
        ...(threadId ? { threadId } : {}),
        ...(isGit ? {} : { isNotARepository: true }),
        ...(source === "branch" ? { base: "origin/main" } : {}),
      };
    },
    "review.file": (demo, { source, path, ...checkout }) => {
      const file = placeOf(demo, checkout)?.files.find((f) => f.path === path);
      return file ? { file: cardOf(file, source), hunks: file.hunks } : null;
    },
    "review.comments": (_demo, { threadId }) => ({
      comments: commentsOf(threadId),
    }),
    "review.add_comment": (_demo, { threadId, commentId, ...comment }) => {
      const { startLine, endLine } = comment;
      return setComments(threadId, [
        ...commentsOf(threadId).filter((c) => c.id !== commentId),
        {
          id: commentId,
          ...comment,
          createdAt: Date.now(),
          anchor: { startLine, endLine },
        },
      ]);
    },
    "review.edit_comment": (_demo, { threadId, commentId, body }) =>
      commentsOf(threadId).some((c) => c.id === commentId)
        ? setComments(
            threadId,
            commentsOf(threadId).map((c) =>
              c.id === commentId ? { ...c, body } : c,
            ),
          )
        : null,
    "review.delete_comments": (_demo, { threadId, commentIds }) =>
      setComments(
        threadId,
        commentsOf(threadId).filter((c) => !commentIds.includes(c.id)),
      ),
    "review.send": (demo, { commentIds, ...message }) => {
      const { threadId } = message;
      const left = commentsOf(threadId);
      if (!commentIds.every((id) => left.some((c) => c.id === id))) return null;
      const sent = writing.answers["compose.send"](demo, message);
      return (
        sent &&
        setComments(
          threadId,
          left.filter((c) => !commentIds.includes(c.id)),
        )
      );
    },
  };

  return {
    answers,
    placeOf,
    /** The demo is gone. */
    forget: () => comments.clear(),
  };
}
