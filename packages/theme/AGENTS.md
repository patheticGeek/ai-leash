# packages/theme

The app's look, package `@ai-leash/theme`: the Astryx theme `ai-leash` and
both logo SVGs. The desktop app (`apps/desktop`), the phone app
(`apps/mobile`, through `packages/ui`), the web demo (`apps/demo`) and the docs site (`apps/www`) depend on it with `workspace:*`. The repo root's `AGENTS.md`
has the repo-wide context; `apps/desktop/AGENTS.md` has the rules for how
the app uses the theme (Astryx-only UI, StyleX, what the theme changes and
why). Paths here are relative to `packages/theme/`.

## Layout

```
themes/ai-leash/      the Astryx theme editor's source: ai-leash.settings.json
                      (its checked settings), ai-leash.theme.ts, the built
                      ai-leash.css/.js, history and palette
src/themes/ai-leash/  the editor's app copy of the built theme (descriptor,
                      source, module, stylesheets) — generated, don't edit
src/phone/            the phone's theme, `ai-leash-phone`: ai-leash with a
                      phone's sizes and type. ai-leash-phone.theme.ts is
                      written by hand, the rest is built from it
astryx.integration.mjs  makes this package an Astryx integration whose
                      theme root is src/themes
public/logo.svg       square app icon: the desktop app serves it at
                      /logo.svg (Vite publicDir), it is the source for
                      the Tauri icons, and the docs site's favicon
assets/logo.svg       "ai leash" text wordmark (@ai-leash/ui's Logo,
                      the docs site's navbar logo)
assets/characters/    the Sanrio character themes' prototype artwork, one
                      PNG per character id (@ai-leash/ui's
                      `CHARACTER_ARTWORK`, on the desktop and the phone)
```

Exports: `@ai-leash/theme/themes/ai-leash` (+ `.css`, `.fonts.css`), the
built theme `astryx theme add` wires into an app;
`@ai-leash/theme/phone` (+ `.css`), the phone's;
`@ai-leash/theme/logo.svg`, `@ai-leash/theme/wordmark.svg` and
`@ai-leash/theme/characters/<id>.png`.

## The theme

Change the theme only through the Astryx theme editor, run from this
folder: the editor keeps its source in `themes/<theme>/` and rewrites its
app copy in `src/themes/<theme>/` after every change, both relative to
the package it runs in, so they live here together.

```bash
pnpm exec astryx experimental theme editor how "<what you want>"
pnpm exec astryx experimental theme editor set ai-leash <thing> <value> [--on <part>]
pnpm exec astryx experimental theme editor show ai-leash --png   # then open the PNGs
```

A change here reaches the apps without re-adding it: `packages/ui`'s
generated `src/astryx-themes.ts` imports the built theme from this package
(`pnpm exec astryx theme add ai-leash --package @ai-leash/theme`, run in
`packages/ui`, writes it; re-running it reports `changed: false`), and
every app gets it from ui's `UiRoot`.

Theme pictures (`editor show ai-leash --png`) need a browser: a system
Chrome/Chromium, or Playwright (`pnpm add -D playwright && pnpm exec
playwright install chromium-headless-shell`; don't commit the added
dependency). The pictures, the sheet pages and `*.pictures.json` are
gitignored. The comment stamp at the end of `preview.html` changes from
one checkout to another; don't commit a change that is only that.

### The phone's

`src/phone/ai-leash-phone.theme.ts` extends `ai-leash` and only changes sizes,
type, corners and a few components, never a colour. A change to `ai-leash` reaches it
once it's built again, so do that after either changes, from this folder:

```bash
pnpm exec astryx theme build src/phone/ai-leash-phone.theme.ts
```

It isn't made with the theme editor, and isn't one of `ai-leash`'s `adaptations`: those go by
the screen's width or a coarse pointer, and would change a narrow desktop window or a laptop
with a touch screen. `ai-leash` has a type scale of its own for a coarse pointer, so the
tokens are in the phone theme's `adaptations` a second time. Only the phone app
(`phoneTheme` in `@ai-leash/ui/mobile`), its stories and the web demo's phone use it.

## Logos

Both logo SVGs share one gradient (`ai-leash-gradient`, orange→purple)
and one leash-motif color (`#a8672b`, curvy strap + loop). Multi-glyph
gradient fills must live in a **single `<path>` element** with a
combined multi-subpath `d` — `gradientUnits="objectBoundingBox"` (the
default) restarts the gradient per-element, so splitting glyphs across
separate `<path>`s makes the gradient repeat instead of sweep once.

Verify any SVG/logo change by rasterizing and looking at it, not by
reading the markup — `rsvg-convert public/logo.svg -o /tmp/x.png -w 512`
then `Read` the PNG.

After editing `public/logo.svg`, regenerate the app's icons from
`apps/desktop`, then delete the `src-tauri/icons/{android,ios}`
directories it also writes (we don't make Android/iOS apps):

```bash
pnpm tauri icon ../../packages/theme/public/logo.svg
rm -rf src-tauri/icons/android src-tauri/icons/ios
```

The docs site (`apps/www`) copies both logos as its favicon and navbar
logo on every build, so a logo change shows up there too.

Keep `public/` to the one icon: the desktop app serves the whole folder
as its public folder.
