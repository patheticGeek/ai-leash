# apps/www

The docs site, package `@ai-leash/www`: Nextra, statically exported and
deployed to GitHub Pages by `.github/workflows/docs.yml`. The repo root's
`AGENTS.md` has the repo-wide context; `README.md` here explains how the
content is generated. Paths here are relative to `apps/www/`.

```bash
pnpm dev     # http://localhost:3000
pnpm build   # static export to out/
pnpm run sync  # what both run first: the docs content, and the web demo
# from the repo root: pnpm --filter @ai-leash/www dev (or build)
```

## Conventions

- Site content (`src/content/**`, except the `_meta.js` files) and its
  favicon/navbar logo are generated, gitignored, and rebuilt by
  `scripts/sync-docs.mjs` on every `predev`/`prebuild` — single source
  of truth is the root `README.md` / `docs/features/*.md` / the two logo
  SVGs in `@ai-leash/theme` (`packages/theme`). Don't hand-edit generated
  output.
- `public/demo/` is generated too, and gitignored: `sync` builds
  `@ai-leash/demo` (a devDependency) and `scripts/sync-demo.mjs` copies its
  `dist/`. Change `apps/demo`, not the copy. It's served at `/demo/`, with
  the trailing slash, since its URLs are relative.
- The landing page's laptop (`src/app/workspace-preview.jsx`) shows that
  demo in an iframe, laid out at 1440x810 and scaled to fit. Below 900px
  wide it's a tall window instead, where the demo shows one pane at a time
  at its real size (three quarters of it under 640px); it takes no touches
  there, so a swipe scrolls the page. The page's radios pick the scene and follow the demo's tour, over the messages in
  `apps/demo/AGENTS.md`; a new scene there needs a view here (and a rule in
  `site.css`). The `public/*.webp` screenshots are hand-made and stay: they
  show until the demo is running, and without JavaScript, where `site.css`
  alone switches them. With reduced motion the demo itself shows each
  scene still, and a Play demo button over it starts it.
- `/download` (`src/app/download/`) is hand-written, like the landing page, and
  shares its header and footer (`site-chrome.jsx`). It asks GitHub for the
  releases in the browser; which one is the newest, which file is whose and what
  the visitor runs are `@ai-leash/core/releases`, which the phone app uses too.
  Its install steps are the root README's Install section, and what you'll need
  is from `docs/features/threads.md` ("Choose who answers"): change both.
- The docs site is a static export served from the root of
  `https://ai-leash.pgd.sh` (GitHub Pages custom domain, DNS on
  Cloudflare), so there is no `basePath` — local assets are plain
  root-relative `<img src="/…">`. Don't reintroduce a `basePath`.
- MDX (`@mdx-js/mdx` via Nextra) chokes on a `{` landing as the first
  character of a soft-wrapped continuation line inside a list item —
  even inside an inline code span. `sync-docs.mjs` works around this by
  joining embedded newlines within inline code spans before MDX sees
  them (safe per CommonMark: an embedded code-span line ending already
  renders as a single space); fenced ` ``` ` blocks are left alone.
