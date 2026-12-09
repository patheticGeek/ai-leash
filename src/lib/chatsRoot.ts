import { api } from "./tauriApi";

// Where chats without a project run (`commands::chats_root` in Rust: the
// home directory). Loaded once at startup (`initializeStartupSession`)
// so the checkout helpers can read it synchronously.
let chatsRoot: string | null = null;

export async function loadChatsRoot(): Promise<string> {
  if (chatsRoot === null) {
    try {
      chatsRoot = await api.getChatsRoot();
    } catch {
      return "";
    }
  }
  return chatsRoot;
}

// `""` until `loadChatsRoot` has run.
export function getChatsRoot(): string {
  return chatsRoot ?? "";
}

// A chat that belongs to no project (`projectRoot: null`) — see
// `ChatKind::Projectless` in Rust.
export function isProjectless(c: { projectRoot: string | null }): boolean {
  return c.projectRoot === null;
}
