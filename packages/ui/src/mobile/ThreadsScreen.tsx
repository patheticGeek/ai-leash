import type { RemotePrompt, RemoteThread } from "@ai-leash/core/remote";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { MessagesSquare, Settings } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { PanelEmptyState, PanelSkeletonRows } from "../panels/PanelStates";
import { MetaText } from "../primitives";
import { useHostClock } from "../thread/useHostClock";
import { MobileScreen } from "./MobileScreen";
import {
  connectionLabel,
  type MobileConnection,
  threadRows,
} from "./threadRows";

export interface ThreadsScreenProps {
  connection: MobileConnection;
  threads: readonly RemoteThread[];
  prompts: readonly RemotePrompt[];
  onOpenThread: (id: string) => void;
  onOpenSettings: () => void;
  onRetry: () => void;
}

// The phone's main screen: the computer's threads and how each one is, those
// that wait on the user first.
export function ThreadsScreen({
  connection,
  threads,
  prompts,
  onOpenThread,
  onOpenSettings,
  onRetry,
}: ThreadsScreenProps) {
  const now = useHostClock(1000);
  const rows = threadRows(threads, prompts, now);
  return (
    <MobileScreen
      title={connection.hostName}
      subtitle={connectionLabel(connection)}
      padding={0}
      end={
        <IconButton
          variant="ghost"
          size="lg"
          label="Settings"
          icon={<Settings size={20} />}
          onClick={onOpenSettings}
        />
      }
    >
      {connection.phase === "retrying" && (
        <Banner
          status="error"
          container="section"
          title={`Can't reach ${connection.hostName}`}
          description={connection.detail}
          endContent={
            <Button
              variant="secondary"
              size="sm"
              label="Retry now"
              onClick={onRetry}
            />
          }
        />
      )}
      {rows.length > 0 ? (
        <PanelRows
          label="Threads"
          onActivate={onOpenThread}
          rows={rows.map((row) => ({
            id: row.id,
            label: row.name,
            startContent: (
              <StatusDot
                variant={row.status.variant}
                label={row.status.label}
                isPulsing={row.isRunning}
              />
            ),
            description: [row.status.label, row.projectName]
              .filter(Boolean)
              .join(" · "),
            endContent: row.time && (
              <MetaText type="supporting" color="secondary">
                {row.time}
              </MetaText>
            ),
          }))}
        />
      ) : connection.phase === "connecting" ? (
        <PanelSkeletonRows />
      ) : (
        <PanelEmptyState
          icon={MessagesSquare}
          title="No threads yet"
          description="Threads you start on your computer show up here."
        />
      )}
    </MobileScreen>
  );
}
