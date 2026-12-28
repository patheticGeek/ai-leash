import { formatDuration } from "@ai-leash/core/text";
import { type RunningGroup, rateLimitText } from "@ai-leash/core/workspace";
import { Bot, Square, SquareTerminal, X } from "lucide-react";
import { useHostClock } from "../thread/useHostClock";
import type { RunningUnder } from "./openThread";
import { type PhoneRow, PhoneRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

export interface RunningSheetProps {
  isOpen: boolean;
  onClose: () => void;
  // The banner's one line.
  title: string;
  running: RunningUnder;
  onOpenThread: (id: string) => void;
  // Left out when this phone may not, all three.
  onStopSubAgent?: (id: string) => void;
  onForgetLimit?: (id: string) => void;
  onStopTerminal?: (id: string) => void;
  // Left out where what they said can't be looked at from here.
  onOpenTerminal?: (id: string) => void;
}

type Terminal = RunningUnder["own"][number];

// What runs under a thread: what the desktop's `RunningBanner` opens to
// (`RunningTree`). Its sub-agents, oldest first, with those that stopped at a
// usage limit, each with the background terminals it started under it. Then the
// thread's own. A tap opens a sub-agent's thread, or what a terminal said.
export function RunningSheet({
  isOpen,
  onClose,
  title,
  running,
  onOpenThread,
  onStopSubAgent,
  onForgetLimit,
  onStopTerminal,
  onOpenTerminal,
}: RunningSheetProps) {
  const now = useHostClock(isOpen ? 1000 : null);
  const elapsed = (startedAt: number) =>
    formatDuration((now - startedAt) / 1000);

  const terminalRow = (
    { id, title: named, command, startedAt }: Terminal,
    parentId?: string,
  ): PhoneRow => ({
    id: `terminal:${id}`,
    parentId,
    label: named ?? command,
    icon: SquareTerminal,
    value: elapsed(startedAt * 1000),
    buttons: onStopTerminal && [
      {
        label: "Stop terminal",
        icon: Square,
        onClick: () => onStopTerminal(id),
      },
    ],
  });
  const subAgentRow = ({
    agent: { subThreadId: id, description, startedAt, rateLimitResetAt },
    status,
  }: RunningGroup): PhoneRow => {
    const shared = { id, label: description, icon: Bot };
    switch (status) {
      case "running":
        return {
          ...shared,
          value: elapsed(startedAt),
          buttons: onStopSubAgent && [
            {
              label: "Stop sub-agent",
              icon: Square,
              onClick: () => onStopSubAgent(id),
            },
          ],
        };
      case "limited":
        return {
          ...shared,
          description: rateLimitText(rateLimitResetAt, now),
          descriptionLines: 1,
          buttons: onForgetLimit && [
            {
              label: "Remove from the list",
              icon: X,
              onClick: () => onForgetLimit(id),
            },
          ],
        };
      // Only what it started still runs.
      case "waiting":
        return { ...shared, value: "Waiting" };
    }
  };

  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title={title}>
      <PhoneRows
        label="Running sub-agents and background terminals"
        isTree
        onActivate={(id) => {
          if (id.startsWith("terminal:")) {
            onOpenTerminal?.(id.slice("terminal:".length));
          } else if (
            running.agents.some(({ agent }) => agent.subThreadId === id)
          ) {
            onOpenThread(id);
          }
        }}
        rows={[
          ...running.agents.flatMap((group) => [
            subAgentRow(group),
            ...group.commands.map((terminal) =>
              terminalRow(terminal, group.agent.subThreadId),
            ),
          ]),
          ...running.own.map((terminal) => terminalRow(terminal)),
        ]}
      />
    </PhoneSheet>
  );
}
