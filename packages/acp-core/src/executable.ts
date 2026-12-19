import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * An executable on `PATH`, like `which` (with `PATHEXT` on Windows): how
 * an adapter finds the user's installed vendor CLI.
 */
export function findOnPath(
  name: string,
  env: Record<string, string | undefined>,
): string | undefined {
  const exts =
    process.platform === "win32"
      ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")
      : [""];
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, name + ext);
      try {
        accessSync(p, constants.X_OK);
        return p;
      } catch {}
    }
  }
  return undefined;
}

/** Whether `path` is an executable file. */
export function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
