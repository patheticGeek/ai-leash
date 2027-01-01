// A bare ACP client: raw JSON-RPC, so nothing the agent sends is hidden by an SDK.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import readline from "node:readline";

export const ROOT = resolve(import.meta.dirname, "..");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

/** A throwaway project and home; `live` uses the real login instead. */
export function workspace(name: string, live = false) {
  const base = join(ROOT, "scratch", name);
  rmSync(base, { recursive: true, force: true });
  const cwd = join(base, "project"),
    home = join(base, "home");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(join(home, ".gemini/antigravity-cli"), { recursive: true });
  const run = join(ROOT, "runs", `${name}-${stamp}`);
  mkdirSync(run, { recursive: true });
  writeFileSync(
    join(home, ".gemini/antigravity-cli/settings.json"),
    JSON.stringify({ modelProvider: "gemini", trustedWorkspaces: [cwd] }),
  );
  return { cwd, home, run, live };
}
export type Workspace = ReturnType<typeof workspace>;
type Handler = (params: any) => any;

export function connect(
  ws: Workspace,
  baseUrl: string,
  on: Record<string, Handler> = {},
  flags: string[] = [],
) {
  const env: NodeJS.ProcessEnv = ws.live
    ? { ...process.env }
    : {
        PATH: process.env.PATH,
        HOME: ws.home,
        LANG: "C.UTF-8",
        GEMINI_API_KEY: "mock-key",
        GOOGLE_GEMINI_BASE_URL: baseUrl,
        AGY_CLI_DISABLE_AUTO_UPDATE: "1",
        ANTIGRAVITY_DISABLE_TELEMETRY: "1",
      };
  const child = spawn(
    "agy",
    [
      "acp",
      "--disable-telemetry",
      "--log-file",
      join(ws.run, "agy.log"),
      ...flags,
    ],
    { cwd: ws.cwd, env },
  );
  child.stderr.on("data", (d) => appendFileSync(join(ws.run, "stderr.log"), d));
  const log = (dir: string, m: unknown) =>
    appendFileSync(
      join(ws.run, "acp.jsonl"),
      `${JSON.stringify({ t: Date.now(), dir, m })}\n`,
    );
  const pending = new Map<number, (m: any) => void>();
  const events: any[] = [];
  const write = (m: unknown) => {
    log("out", m);
    child.stdin.write(`${JSON.stringify(m)}\n`);
  };
  readline.createInterface({ input: child.stdout }).on("line", async (line) => {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return log("junk", line);
    }
    log("in", m);
    if (m.method) {
      events.push(m);
      if (m.id === undefined) return;
      const h = on[m.method];
      if (!h)
        return write({
          jsonrpc: "2.0",
          id: m.id,
          error: { code: -32601, message: "no handler" },
        });
      write({ jsonrpc: "2.0", id: m.id, result: await h(m.params) });
    } else {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    }
  });
  let id = 0;
  return {
    events,
    child,
    notify: (method: string, params: unknown) =>
      write({ jsonrpc: "2.0", method, params }),
    call: (method: string, params: unknown, ms = 60000): Promise<any> =>
      new Promise((ok) => {
        const n = ++id;
        const timer = setTimeout(() => ok({ timeout: true }), ms);
        pending.set(n, (m) => {
          clearTimeout(timer);
          ok(m);
        });
        write({ jsonrpc: "2.0", id: n, method, params });
      }),
    updates: () =>
      events
        .filter((e) => e.method === "session/update")
        .map((e) => e.params.update),
    close: () =>
      new Promise<void>((f) => {
        child.once("exit", () => f());
        child.stdin.end();
        setTimeout(() => child.kill("SIGKILL"), 5000).unref();
      }),
  };
}

// What AI Leash's v1 connection advertises (acp/connection_v1.rs).
export const INIT = {
  protocolVersion: 1,
  clientInfo: { name: "probe", version: "0" },
  clientCapabilities: {
    terminal: true,
    elicitation: { form: {} },
    session: { compaction: {} },
  },
};
