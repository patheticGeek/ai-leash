import { Button } from "@astryxdesign/core/Button";
import { ChatSystemMessage } from "@astryxdesign/core/Chat";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { MessagesSquare, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useConversation } from "../../data/conversations";
import { getPreferences } from "../../data/preferences";
import { taskLabel } from "../../lib/taskLabel";
import { api, type ConversationSummary } from "../../lib/tauriApi";
import { isPermissionMode, useAppStore, type WorkspaceTab } from "../../store";
import ChatPanel from "./ChatPanel";
import TranscriptState from "./components/messages/TranscriptState";

const styles = stylex.create({
  fill: { height: "100%", minHeight: 0 },
});

// Before the side chat's `ChatPanel` mounts (it reads its agent pick once,
// at mount), hydrate only an explicit saved pick. Otherwise the global side
// chat model default applies in `useChatSession`. Its permission mode is its
// own (Ask when new).
function seedSelection(row: ConversationSummary, main: string) {
  const s = useAppStore.getState();
  const side = row.id;
  if (!s.conversationBackend[side]) {
    if (row.backend) {
      s.setConversationBackend(side, {
        backendId: row.backend,
        model: row.model ?? "",
        effort: row.effort,
        agentMode: row.agentMode,
      });
    } else {
      const mainPick = s.conversationBackend[main];
      // A side chat default with its own agent beats inheriting the main chat's.
      if (mainPick && !getPreferences().sideChatDefaultBackend) {
        const p = getPreferences();
        s.setConversationBackend(side, {
          ...mainPick,
          model: p.sideChatDefaultModel,
          effort: p.sideChatDefaultEffort || mainPick.effort,
          agentMode: p.sideChatDefaultAgentMode || null,
        });
      }
    }
  }
  if (
    !s.permissionMode[side] &&
    isPermissionMode(row.permissionMode) &&
    row.permissionMode !== "ask-first"
  ) {
    s.setPermissionMode(side, row.permissionMode);
  }
}

// How the transcript names the main chat: "the project chat", "Task 83", or
// the chat's title.
function mainChatName(main: ConversationSummary | undefined): string {
  if (main?.role === "project") return "the project chat";
  if (main?.taskNumber != null) return taskLabel(main.taskNumber);
  return main?.title ? `“${main.title}”` : "this chat";
}

// A side chat (`kind: "sidechat"`): a throwaway chat for a quick side
// question, opened from the chat on screen (its "main chat", `tab.sessionId`)
// and shown in a tab of its side panel. It's a whole `ChatPanel` — composer,
// agent picker, permission prompts — on its own session
// (`tab.sideSessionId`), in the main chat's checkout. It starts with none of
// the main chat's history; its agent reads it with `read_main_chat` when it
// needs to. Closing the tab deletes it (`panelSlice.closeTab`). See
// `docs/features/agent-chat.md`, "Side chats".
export default function SideChatTab({ tab }: { tab: WorkspaceTab }) {
  const main = tab.sessionId;
  const side = tab.sideSessionId;
  const projectRoot = useAppStore((s) => s.projectRoot);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Every mount (and Try again) re-opens it, so a tab restored after a
  // restart points at the main chat's checkout again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is trigger-only — bumping it re-runs the open for Try again
  useEffect(() => {
    if (!main || !side) return;
    let cancelled = false;
    setError(null);
    api
      .openSideChat(main, side)
      .then((row) => {
        if (cancelled) return;
        seedSelection(row, main);
        setReady(true);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [main, side, attempt]);

  // The tab is just "Side chat"; which chat it's for is said in it.
  const which = mainChatName(useConversation(main ?? null));

  if (error || !main || !side) {
    return (
      <VStack xstyle={styles.fill} vAlign="center">
        <EmptyState
          icon={<Icon icon={TriangleAlert} size="lg" color="error" />}
          title="Couldn't open this side chat"
          description={`${error ?? "It has no chat to belong to"}. Close the tab and open a new side chat.`}
          actions={
            error ? (
              <Button
                variant="primary"
                label="Try again"
                icon={<Icon icon={RotateCcw} size="sm" />}
                onClick={() => setAttempt((n) => n + 1)}
              />
            ) : undefined
          }
        />
      </VStack>
    );
  }
  // `projectRoot` is null when the main chat has no project.
  if (!ready) {
    return (
      <VStack xstyle={styles.fill} padding={4}>
        <TranscriptState state="loading" />
      </VStack>
    );
  }
  return (
    <ChatPanel
      sessionId={side}
      projectRoot={projectRoot}
      compact
      showCheckout={false}
      sideChat
      leading={
        <ChatSystemMessage
          icon={<Icon icon={MessagesSquare} size="xsm" color="secondary" />}
        >
          {`Side chat for ${which}`}
        </ChatSystemMessage>
      }
      emptyState={
        <EmptyState
          icon={<Icon icon={MessagesSquare} size="lg" color="secondary" />}
          title={`Side chat for ${which}`}
          description="Ask a quick side question. It reads that chat only when it needs to, and nothing here reaches it. Closing the tab throws it away."
        />
      }
    />
  );
}
