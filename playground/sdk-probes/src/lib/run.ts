// Shared probe harness: a scratch workspace per run and a JSONL log of
// everything the SDK sent, so findings can be checked later instead of
// trusted from memory.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export interface Run {
  name: string;
  dir: string;
  /** Throwaway project the agent works in; never the repo. */
  workspace: string;
  log(kind: string, data: unknown): void;
  note(text: string): void;
  check(label: string, ok: boolean, detail?: unknown): void;
  finish(): void;
}

export function startRun(name: string): Run {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = join(root, "runs", `${name}-${stamp}`);
  const workspace = join(root, "scratch", `${name}-${stamp}`);
  mkdirSync(dir, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  writeFileSync(
    join(workspace, "README.md"),
    "# scratch\n\nA throwaway project for SDK probes.\n",
  );
  writeFileSync(join(workspace, "notes.txt"), "alpha\nbeta\ngamma\n");
  const events = join(dir, "events.jsonl");
  const checks: { label: string; ok: boolean; detail?: unknown }[] = [];
  const notes: string[] = [];
  const t0 = Date.now();
  return {
    name,
    dir,
    workspace,
    log(kind, data) {
      appendFileSync(
        events,
        `${JSON.stringify({ t: Date.now() - t0, kind, data }, replacer)}\n`,
      );
    },
    note(text) {
      notes.push(text);
      console.log(`  · ${text}`);
    },
    check(label, ok, detail) {
      checks.push({ label, ok, detail });
      console.log(
        `  ${ok ? "PASS" : "FAIL"} ${label}${detail === undefined ? "" : ` — ${short(detail)}`}`,
      );
    },
    finish() {
      writeFileSync(
        join(dir, "summary.json"),
        JSON.stringify(
          { name, ms: Date.now() - t0, checks, notes },
          replacer,
          2,
        ),
      );
      console.log(
        `\n${name}: ${checks.filter((c) => c.ok).length}/${checks.length} passed · log ${dir}`,
      );
    },
  };
}

function replacer(_k: string, v: unknown) {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Error)
    return { name: v.name, message: v.message, stack: v.stack };
  return v;
}

export function short(v: unknown, n = 160): string {
  const s = typeof v === "string" ? v : JSON.stringify(v, replacer);
  return s && s.length > n ? `${s.slice(0, n)}…` : String(s);
}

export function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${what}`)), ms),
    ),
  ]);
}
