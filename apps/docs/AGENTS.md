# apps/docs

The docs site, package `@ai-leash/docs`: Nextra, statically exported and
deployed to GitHub Pages by `.github/workflows/docs.yml`. The repo root's
`AGENTS.md` has the repo-wide context; `README.md` here explains how the
content is generated. Paths here are relative to `apps/docs/`.

```bash
pnpm dev     # http://localhost:3000
pnpm build   # static export to out/
# from the repo root: pnpm --filter @ai-leash/docs dev (or build)
```

## Conventions

- Site content (`src/content/**`, except the `_meta.js` files) and its
  favicon/navbar logo are generated, gitignored, and rebuilt by
  `scripts/sync-docs.mjs` on every `predev`/`prebuild` — single source
  of truth is the root `README.md` / `docs/features/*.md` / the two logo
  SVGs in `@ai-leash/theme` (`packages/theme`). Don't hand-edit generated
  output.
- Static export + `basePath: "/ai-leash"` on the docs site
  (`next.config.mjs`): `next/image` in `unoptimized` mode does **not**
  prepend `basePath` to `src` — use a plain `<img>` with the basePath
  hardcoded (matches the existing pattern for `GITHUB_BLOB_BASE` etc.),
  not `next/image`, for local assets there.
- MDX (`@mdx-js/mdx` via Nextra) chokes on a `{` landing as the first
  character of a soft-wrapped continuation line inside a list item —
  even inside an inline code span. `sync-docs.mjs` works around this by
  joining embedded newlines within inline code spans before MDX sees
  them (safe per CommonMark: an embedded code-span line ending already
  renders as a single space); fenced ` ``` ` blocks are left alone.
