import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { HStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import {
  Bot,
  BotMessageSquare,
  ExternalLink,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  type AgentListKind,
  isOpenHelper,
  listKindOf,
  roleLabel,
  type SubAgentTask,
  statusDotFor,
  useSubAgentsQuery,
} from "@/data/subAgents";
import { formatDuration, formatTime } from "@/lib/format";
import { api } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";
import {
  PanelEmptyState,
  PanelErrorState,
  SkeletonRows,
} from "./PanelListState";

const COPY = {
  subagents: {
    noun: "sub-agent",
    errorTitle: "Couldn't load sub-agents",
    emptyTitle: "No sub-agents yet",
    emptyDescription:
      "When the agent hands a one-shot job to a sub-agent with spawn_sub_agent, it shows up here.",
    icon: Bot,
  },
  helpers: {
    noun: "helper",
    errorTitle: "Couldn't load helpers",
    emptyTitle: "No helpers yet",
    emptyDescription:
      "When the agent starts a long-lived helper with start_helper, it shows up here. Open one to talk to it.",
    icon: BotMessageSquare,
  },
} as const;

function SubAgentDot({ task }: { task: SubAgentTask }) {
  const dot = statusDotFor(task);
  const status = task.status;
  return (
    <StatusDot
      variant={dot.variant}
      label={dot.label}
      tooltip={dot.label}
      isPulsing={status === "running"}
    />
  );
}

// The side panel's Sub agents and Helpers tabs (`kind`): the active
// conversation's one-shot sub-agents, or its long-lived helpers, as compact
// rows (`List` in a zero-padding section, the List owns the inset). A row's
// description starts with the role its chat gave it, if any. A running one
// can be stopped; an open helper (running or waiting for its next message)
// can be closed; a finished or closed one can be deleted.
export default function SubAgentsTab({ kind }: { kind: AgentListKind }) {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const query = useSubAgentsQuery(activeSessionId);
  const { isLoading, error, refetch } = query;
  const tasks = query.tasks.filter((t) => listKindOf(t) === kind);
  const copy = COPY[kind];
  const openChatTab = useAppStore((s) => s.openChatTab);
  const deleteSubAgentTask = useAppStore((s) => s.deleteSubAgentTask);

  // Ticks once a second so a running task's "running for" duration keeps
  // advancing — only while something is actually running, since otherwise
  // every finished duration is fixed and nothing needs to re-render.
  const hasRunning = tasks.some((t) => t.status === "running");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!hasRunning) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasRunning]);

  if (isLoading) return <SkeletonRows />;
  if (error && tasks.length === 0) {
    return (
      <PanelErrorState
        title={copy.errorTitle}
        error={error}
        onRetry={() => void refetch()}
      />
    );
  }
  if (tasks.length === 0) {
    return (
      <PanelEmptyState
        icon={copy.icon}
        title={copy.emptyTitle}
        description={copy.emptyDescription}
      />
    );
  }

  const sorted = [...tasks].sort((a, b) => b.startedAt - a.startedAt);

  return (
    <List density="compact" hasDividers edge="padded">
      {sorted.map((task) => {
        const running = task.status === "running";
        const duration = formatDuration(
          ((running ? now : (task.endedAt ?? now)) - task.startedAt) / 1000,
        );
        const open = () => openChatTab(task.subSessionId, task.description);
        return (
          <ListItem
            key={task.subSessionId}
            onClick={open}
            startContent={<SubAgentDot task={task} />}
            label={task.description}
            description={[
              task.role && roleLabel(task.role),
              `${task.model}${task.effort ? ` (${task.effort})` : ""}`,
              `started ${formatTime(task.startedAt)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
            endContent={
              <HStack gap={1} vAlign="center">
                {task.status !== "idle" && (
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {duration}
                  </Text>
                )}
                {running ? (
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={`Stop ${copy.noun}`}
                    tooltip={`Stop ${copy.noun}`}
                    icon={<Icon icon={Square} size="sm" />}
                    onClick={() => void api.cancelPrompt(task.subSessionId)}
                  />
                ) : (
                  <MoreMenu
                    size="sm"
                    label={`${roleLabel(copy.noun)} options`}
                    items={[
                      {
                        label: "Open its conversation",
                        icon: <Icon icon={ExternalLink} size="sm" />,
                        onClick: open,
                      },
                      { type: "divider" },
                      isOpenHelper(task)
                        ? {
                            label: "Close",
                            icon: <Icon icon={X} size="sm" />,
                            onClick: () =>
                              void api.closeSubAgent(task.subSessionId),
                          }
                        : {
                            label: "Delete",
                            icon: <Icon icon={Trash2} size="sm" />,
                            variant: "destructive",
                            onClick: () =>
                              activeSessionId &&
                              deleteSubAgentTask(
                                activeSessionId,
                                task.subSessionId,
                              ),
                          },
                    ]}
                  />
                )}
              </HStack>
            }
          />
        );
      })}
    </List>
  );
}
