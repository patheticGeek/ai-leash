// The files of the demo's projects. A thread's checkout has its changes in it
// (`demoReview`). Made up, as all of the demo.

import type { ChangedFile, CheckoutRef } from "@ai-leash/core/types";
import type { DemoDesk } from "./demoDesk";
import { MUG_JPG, PRICES_PDF } from "./demoMedia";
import { type DemoMethods, type DemoPart, notFound } from "./demoPart";
import { type DemoFile, placeOf } from "./demoReview";
import type { ComputerLink } from "./hostLink";

/** Text, or what isn't in base64; null for something no app shows. */
type Content = string | { base64: string } | null;
type Files = Readonly<Record<string, Content>>;

const lines = (...text: string[]) => text.join("\n");

const STUDIO: Files = {
  ".gitignore": "dist\nnode_modules\n.env\n",
  ".env": "SHOP_NAME=Demo Studio\n",
  "AGENTS.md": lines(
    "# Studio",
    "",
    "The shop's site. Run `pnpm test` before you say you're done.",
    "",
    "- Components are in `src`, one folder for each page.",
    "- The build is `scripts/build.ts`.",
  ),
  "README.md": lines(
    "# Studio",
    "",
    "The shop: a gallery, a cart and a checkout.",
    "",
    "## Run it",
    "",
    "```bash",
    "pnpm install",
    "pnpm dev",
    "```",
    "",
    "The [build](scripts/build.ts) puts the site in `dist`. What things cost is",
    "in the [price list](docs/prices.pdf).",
    "",
    "| Page | Where |",
    "| --- | --- |",
    "| Gallery | `src/gallery` |",
    "| Checkout | `src/checkout` |",
  ),
  "docs/prices.pdf": { base64: PRICES_PDF },
  "public/favicon.svg": lines(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
    '  <rect width="32" height="32" rx="8" fill="#7c3aed" />',
    '  <circle cx="16" cy="16" r="7" fill="#fff" />',
    "</svg>",
  ),
  "package.json": lines(
    "{",
    '  "name": "studio",',
    '  "private": true,',
    '  "type": "module",',
    '  "scripts": {',
    '    "dev": "vite",',
    '    "build": "node scripts/build.ts",',
    '    "test": "vitest"',
    "  }",
    "}",
  ),
  "photos/mug.jpg": { base64: MUG_JPG },
  "scripts/build.ts": lines(
    'import { build } from "./bundle";',
    "",
    'await build({ entry: "src/main.tsx", outDir: "dist" });',
    "",
    'console.log("Done");',
  ),
  "scripts/bundle.ts": lines(
    "export interface Bundle {",
    "  entry: string;",
    "  outDir: string;",
    "}",
    "",
    "export async function build({ entry, outDir }: Bundle) {",
    '  const { rolldown } = await import("rolldown");',
    "  const bundle = await rolldown({ input: entry });",
    "  await bundle.write({ dir: outDir });",
    "}",
  ),
  "shop.db": null,
  "src/checkout/Item.tsx": lines(
    'import type { Product } from "../products";',
    "",
    "interface ItemProps {",
    "  product: Product;",
    "}",
    "",
    "",
    "export function Item({ product }: ItemProps) {",
    "  return <img src={product.photo} />;",
    "}",
    "",
  ),
  "src/checkout/Summary.tsx": lines(
    'import type { Product } from "../products";',
    'import { Item } from "./Item";',
    "",
    "export function Summary({ products }: { products: Product[] }) {",
    "  return products.map((product) => (",
    "    <Item key={product.id} product={product} />",
    "  ));",
    "}",
  ),
  "src/gallery/Gallery.tsx": lines(
    'import type { Product } from "../products";',
    "",
    "export function Gallery({ products }: { products: Product[] }) {",
    "  return products.map(({ id, name }) => <h2 key={id}>{name}</h2>);",
    "}",
  ),
  "src/logo.svg": lines(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">',
    '  <rect width="96" height="96" rx="20" fill="#4d8580" />',
    '  <circle cx="48" cy="48" r="22" fill="#e9e2d6" />',
    "</svg>",
  ),
  "src/main.tsx": 'import "./checkout/Summary";\nimport "./gallery/Gallery";',
  "src/products.ts": lines(
    "export interface Product {",
    "  id: string;",
    "  name: string;",
    "  photo: string;",
    "}",
  ),
  "src/upload/upload.test.ts": lines(
    'import { expect, it } from "vitest";',
    'import { drop, files, photos, progress, sleep, waitFor } from "./testing";',
    "",
    'it("uploads one", async () => {',
    "  drop(photos(1));",
    "  await waitFor(() => expect(files()).toHaveLength(1));",
    "});",
    "",
    'it("says how far it is", async () => {',
    "  drop(photos(1));",
    "  expect(progress()).toBe(0);",
    "  await waitFor(() => expect(progress()).toBe(1));",
    "});",
    "",
    'it("takes only photos", () => {',
    '  drop([new File([], "notes.txt")]);',
    "  expect(files()).toHaveLength(0);",
    "});",
    "",
    'it("uploads several at once", async () => {',
    "  drop(photos(3));",
    "  await sleep(50);",
    "  expect(progress()).toBe(1);",
    "});",
    "",
  ),
};

const OTHER: Files = {
  "README.md": lines("# Blog", "", "Posts are in `posts`, one file each."),
  "posts/hello.md": lines("# Hello", "", "The first one."),
  "src/feed.xml.ts": "export const GET = () => rss({ title, posts });",
};

/** `text` with what the hunks say. */
function patched(text: string, { hunks }: DemoFile): string {
  const rows = text.split("\n");
  for (const hunk of hunks.toReversed()) {
    const start = Number(/-(\d+)/.exec(hunk.header)?.[1] ?? 1);
    const changed = hunk.text.split("\n");
    const isOld = (line: string) => !line.startsWith("+");
    const next = changed.filter((line) => !line.startsWith("-"));
    rows.splice(
      Math.max(start - 1, 0),
      changed.filter(isOld).length,
      ...next.map((line) => line.slice(1)),
    );
  }
  return rows.join("\n");
}

/** Git ignores it: what's in it is only for who may write. */
const IGNORED = ".env";

/** As bytes, one to a character. */
const binaryOf = (content: NonNullable<Content>) =>
  typeof content === "string"
    ? String.fromCharCode(...new TextEncoder().encode(content))
    : atob(content.base64);

/** Its `files.changes` of a project's checkout is `starting`'s, which says how
 * much isn't committed there. */
export function files(
  desk: DemoDesk,
  computer: () => ComputerLink | undefined,
  starting: DemoMethods,
): DemoPart {
  function filesOf(checkout: CheckoutRef) {
    const place = placeOf(desk, checkout);
    const all: Record<string, Content> = { ...(place.isGit ? STUDIO : OTHER) };
    for (const file of place.files) {
      const was = all[file.path];
      if (typeof was === "string") all[file.path] = patched(was, file);
      else if (was === undefined) {
        all[file.path] = patched("", file).trimEnd();
      }
    }
    return { ...place, all, changed: place.files };
  }

  function contentOf(checkout: CheckoutRef, path: string) {
    const content = filesOf(checkout).all[path];
    if (content === undefined) throw notFound("That file is gone.");
    if (path === IGNORED && computer()?.access.level !== "read_write") {
      const message =
        "Git ignores this file, so a device that may only look can't open it.";
      throw { code: "not_allowed", message };
    }
    return content;
  }

  return {
    methods: {
      "files.list": ({ checkout, path }) => {
        const within = path ? `${path}/` : "";
        const folders = new Set<string>();
        const names: { name: string; cannotOpen?: boolean }[] = [];
        for (const [file, content] of Object.entries(filesOf(checkout).all)) {
          if (!file.startsWith(within)) continue;
          const [name, ...rest] = file.slice(within.length).split("/");
          if (rest.length > 0) folders.add(name);
          else
            names.push({ name, ...(content === null && { cannotOpen: true }) });
        }
        const inOrder = (a: string, b: string) => a.localeCompare(b);
        return {
          entries: [
            ...[...folders]
              .sort(inOrder)
              .map((name) => ({ name, isDir: true })),
            ...names.sort((a, b) => inOrder(a.name, b.name)),
          ],
        };
      },
      "files.search": ({ checkout, query }) => {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        return {
          files: Object.entries(filesOf(checkout).all)
            .filter(([path]) =>
              words.every((word) => path.toLowerCase().includes(word)),
            )
            .map(([path, content]) => ({
              path,
              ...(content === null && { cannotOpen: true }),
            })),
        };
      },
      "files.changes": (params) => {
        const { checkout } = params;
        const { isGit, changed } = filesOf(checkout);
        if (!isGit) return { files: [], isNotARepository: true };
        const ignored: ChangedFile = { path: IGNORED, isIgnored: true };
        const all: ChangedFile[] = checkout.threadId
          ? changed.map(({ path, change }) => ({ path, change }))
          : (starting["files.changes"]?.(params).files ?? []);
        return { files: [...all, ignored] };
      },
      "files.text": ({ checkout, path }) => {
        const content = contentOf(checkout, path);
        const read = {
          path,
          page: 0,
          pageCount: 1,
          firstLine: 1,
          version: "1",
        };
        if (typeof content !== "string") {
          return { ...read, text: "", lineCount: 0, isNotText: true };
        }
        // Without the end of the last line.
        const text = content.trimEnd();
        return { ...read, text, lineCount: text.split("\n").length };
      },
      // The demo's only one is an SVG.
      "projects.icon": ({ projectId }) => {
        const path = desk.projects().find((p) => p.id === projectId)?.iconPath;
        const content = path ? contentOf({ projectId }, path) : null;
        if (content === null) return {};
        const data = btoa(binaryOf(content));
        return { dataUrl: `data:image/svg+xml;base64,${data}` };
      },
      "files.bytes": ({ checkout, path, offset = 0 }) => {
        const content = contentOf(checkout, path);
        if (content === null) throw notFound("There's nothing to show of it.");
        const all = binaryOf(content);
        return {
          data: btoa(all.slice(offset)),
          size: all.length,
          version: "1",
        };
      },
    },
    topics: {},
  };
}
