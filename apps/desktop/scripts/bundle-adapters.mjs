// Bundles AI Leash's own ACP adapters (packages/acp-claude, packages/acp-copilot)
// into one JS file each under src-tauri/resources/adapters/, which Tauri ships as
// resources (tauri.conf.json `bundle.resources`) and Rust runs with the
// user's `node` (`backend/builtin.rs`). Runs before every `tauri build`
// (`beforeBuildCommand`); the output is generated and gitignored.
//
// Built from the TypeScript sources (the `@ai-leash/source` export
// condition), so no `tsc` build of the packages is needed first. The node
// target comes from each adapter's own `engines.node`, so the bundle never
// uses syntax its lowest supported Node lacks.
//
// The vendors' native runtimes are left out, not shipped: the adapters run
// the user's installed `claude` / `copilot` instead.
//   - @anthropic-ai/claude-agent-sdk-<platform>: the SDK's own Claude Code
//     (306 MB), used only with `--claude-executable=bundled`.
//   - @microsoft/copilot-sdk-<platform>: the SDK's own Copilot runtime
//     (234 MB), used only when no CLI path is given.
//   - koffi, @koromix/koffi-*: native FFI, used only in the Copilot SDK's
//     in-process mode (`ffiRuntimeHost.js`, which the SDK imports lazily).
//     An ESM bundle can't keep an external import lazy (esbuild hoists it to
//     a top-level `import`, which would fail at startup), so `koffi` becomes
//     a stub, evaluated only if in-process mode ever loads, that says why.
// None of them is loaded at startup, so the bundles start without them.

import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const outDir = join(root, "apps/desktop/src-tauri/resources/adapters");

/** Packages that are never bundled (see above). */
export const EXTERNAL = [
  "@anthropic-ai/claude-agent-sdk-*",
  "@microsoft/copilot-sdk-*",
  "@koromix/koffi-*",
];

/** `koffi`, left out: throws (when first evaluated) instead of loading. */
const koffiStub = {
  name: "koffi-stub",
  setup(b) {
    b.onResolve({ filter: /^koffi$/ }, () => ({
      path: "koffi",
      namespace: "leash-not-shipped",
    }));
    b.onLoad({ filter: /.*/, namespace: "leash-not-shipped" }, () => ({
      contents:
        "throw new Error(\"The Copilot SDK's in-process runtime needs koffi, which AI Leash doesn't ship: the adapter runs your installed copilot CLI instead.\");",
      loader: "js",
    }));
  },
};

const ADAPTERS = ["acp-claude", "acp-copilot"];

/**
 * esbuild's `target` for an `engines.node` range: its lowest version
 * (`^20.19.0 || >=22.12.0` → `node20.19.0`).
 */
export function nodeTarget(range) {
  const versions = [...range.matchAll(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/g)].map(
    (m) => [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)],
  );
  if (versions.length === 0) throw new Error(`no version in "${range}"`);
  versions.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return `node${versions[0].join(".")}`;
}

async function bundle(name) {
  const dir = join(root, "packages", name);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const outfile = join(outDir, `${name}.js`);
  await build({
    entryPoints: [join(dir, "src/bin.ts")],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: nodeTarget(pkg.engines.node),
    conditions: ["@ai-leash/source"],
    external: EXTERNAL,
    plugins: [koffiStub],
    // Bundled CommonJS dependencies call `require`; ESM output has none.
    banner: {
      js: 'import { createRequire as __leashCreateRequire } from "node:module"; const require = __leashCreateRequire(import.meta.url);',
    },
    // The adapter reports its version over ACP (`bin.ts`).
    define: { LEASH_ADAPTER_VERSION: JSON.stringify(pkg.version) },
    legalComments: "linked",
    sourcemap: process.env.AI_LEASH_ADAPTER_SOURCEMAP === "1",
    logLevel: "warning",
  });
  return outfile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rmSync(outDir, { recursive: true, force: true });
  for (const name of ADAPTERS) {
    const file = await bundle(name);
    console.log(`bundled ${name} → ${file}`);
  }
}
