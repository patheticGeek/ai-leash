import { api } from "./tauriApi";

// Where threads without a project run (`commands::threads_root` in Rust: the
// home directory). Loaded once at startup (`initializeStartupThread`)
// so the checkout helpers can read it synchronously.
let threadsRoot: string | null = null;

export async function loadThreadsRoot(): Promise<string> {
  if (threadsRoot === null) {
    try {
      threadsRoot = await api.getThreadsRoot();
    } catch {
      return "";
    }
  }
  return threadsRoot;
}

// `""` until `loadThreadsRoot` has run.
export function getThreadsRoot(): string {
  return threadsRoot ?? "";
}

// A thread that belongs to no project (`projectRoot: null`) — see
// `ThreadKind::Projectless` in Rust.
export function isProjectless(c: { projectRoot: string | null }): boolean {
  return c.projectRoot === null;
}
