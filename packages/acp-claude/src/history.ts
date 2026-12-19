import {
  type EngineHistory,
  type HistoryBoundary,
  InvalidParamsError,
  type SessionSummary,
} from "@ai-leash/acp-core";
import type {
  ForkSessionOptions,
  GetSessionMessagesOptions,
  ListSessionsOptions,
  SDKSessionInfo,
  SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";

/** The SDK's session functions the engine uses (a fake stands in for tests). */
export interface SessionApi {
  listSessions(options?: ListSessionsOptions): Promise<SDKSessionInfo[]>;
  getSessionMessages(
    sessionId: string,
    options?: GetSessionMessagesOptions,
  ): Promise<SessionMessage[]>;
  forkSession(
    sessionId: string,
    options?: ForkSessionOptions,
  ): Promise<{ sessionId: string }>;
}

/** Our cursor ids for Claude: `cl:<message uuid>` (PLAN.md decision Q10). */
const PREFIX = "cl:";

/**
 * `listSessions` as ACP `session/list`. Always scoped to a folder when the
 * client names one: without `dir` the SDK lists every project's sessions
 * (`claude-history.md` §1).
 */
export async function listSessions(
  api: SessionApi,
  filter: { cwd?: string },
): Promise<SessionSummary[]> {
  const list = await api.listSessions(
    filter.cwd ? { dir: filter.cwd } : undefined,
  );
  return list
    .flatMap((s) => {
      const cwd = s.cwd ?? filter.cwd;
      if (!cwd || s.archived) return [];
      return [
        {
          sessionId: s.sessionId,
          cwd,
          ...(s.summary ? { title: s.summary } : {}),
          updatedAt: new Date(s.lastModified).toISOString(),
        },
      ];
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** The user's own text in a transcript message, or undefined (tool results, …). */
function userText(m: SessionMessage): string | undefined {
  if (m.type !== "user" || m.parent_tool_use_id) return undefined;
  const msg = m.message as { content?: unknown } | undefined;
  const c = msg?.content;
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return undefined;
  const texts = c
    .filter((b) => (b as { type?: string }).type === "text")
    .map((b) => (b as { text?: string }).text ?? "");
  return texts.length ? texts.join("\n") : undefined;
}

/**
 * Fork points from `getSessionMessages` (never the transcript file, whose
 * format is Claude Code's own: `claude-history.md` §1). Claude's fork is
 * inclusive (`upToMessageId` keeps that message, §3), so the boundary
 * before user message N is the last message before it: a fork there drops
 * turn N and everything after. The first prompt has no boundary (there is
 * nothing before it to keep).
 */
export function claudeHistory(
  api: SessionApi,
  dirOf: (sessionId: string) => string | undefined,
): EngineHistory {
  const opts = (id: string) => {
    const dir = dirOf(id);
    return dir ? { dir } : {};
  };
  return {
    // Seeding a session (a `SessionStore` serving synthetic entries) works
    // in the probes (`claude-history.md` §5) but relies on an alpha API and
    // an undocumented entry shape; not offered yet.
    seeds: false,
    async boundaries(sessionId) {
      const messages = await api.getSessionMessages(sessionId, opts(sessionId));
      const out: HistoryBoundary[] = [];
      for (let i = 1; i < messages.length; i++) {
        const m = messages[i];
        const before = messages[i - 1];
        if (!m || !before) continue;
        const text = userText(m);
        if (text === undefined) continue;
        out.push({
          cursorId: `${PREFIX}${before.uuid}`,
          messageId: m.uuid,
          excerpt: excerpt(text),
        });
      }
      return out;
    },
    async fork(sessionId, cursorId) {
      if (cursorId !== undefined && !cursorId.startsWith(PREFIX))
        throw new InvalidParamsError(`Not a Claude cursor: ${cursorId}`);
      return api.forkSession(sessionId, {
        ...opts(sessionId),
        ...(cursorId ? { upToMessageId: cursorId.slice(PREFIX.length) } : {}),
      });
    },
  };
}

function excerpt(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}
