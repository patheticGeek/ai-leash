// Copies the web demo's build (apps/demo/dist) to public/demo/, which the
// landing page frames and which is also a page of its own at /demo/. Run
// automatically via predev/prebuild, after the demo is built. The folder is
// gitignored and replaced on every run: change apps/demo instead.
import { cpSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("dist", import.meta.resolve("@ai-leash/demo/package.json")));
const dest = fileURLToPath(new URL("../public/demo", import.meta.url));

if (!existsSync(dist)) {
  throw new Error("apps/demo isn't built: run `pnpm --filter @ai-leash/demo build` first.");
}
rmSync(dest, { recursive: true, force: true });
cpSync(dist, dest, { recursive: true });

console.log("Copied the demo into apps/www/public/demo/");
