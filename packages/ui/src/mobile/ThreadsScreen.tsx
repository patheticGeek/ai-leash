import type { RemotePrompt, RemoteThread } from "@ai-leash/core/remote";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, MessagesSquare, Settings } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { PanelEmptyState, PanelSkeletonRows } from "../panels/PanelStates";
import { MetaText } from "../primitives";
import { useHostClock } from "../thread/useHostClock";
import { ComputersSheet } from "./ComputersSheet";
import { connectionLabel, type MobileComputer } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { THREAD_STATUS, threadRows } from "./threadRows";

const styles = stylex.create({
  // A long name is cut short, never the state next to it.
  name: { minWidth: 0 },
  state: { flexShrink: 0 },
});

export interface ThreadsScreenProps {
  computers: readonly MobileComputer[];
  // The one whose threads these are.
  current: MobileComputer;
  // The sheet to switch between them.
  isComputersOpen: boolean;
  onComputersOpenChange: (isOpen: boolean) => void;
  onSelectComputer: (id: string) => void;
  onAddComputer: () => void;
  threads: readonly RemoteThread[];
  prompts: readonly RemotePrompt[];
  onOpenThread: (id: string) => void;
  onOpenSettings: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// The phone's main screen: one computer's threads and how each one is, those
// that wait on the user first.
export function ThreadsScreen({
  computers,
  current,
  isComputersOpen,
  onComputersOpenChange,
  onSelectComputer,
  onAddComputer,
  threads,
  prompts,
  onOpenThread,
  onOpenSettings,
  onRetry,
  onConnect,
}: ThreadsScreenProps) {
  const { connection } = current;
  const now = useHostClock(1000);
  const rows = threadRows(threads, prompts, now);
  return (
    <MobileScreen
      title={connection.hostName}
      heading={
        <HStack gap={1} align="center">
          <Button
            variant="ghost"
            size="lg"
            label={`${connection.hostName}, switch computer`}
            aria-haspopup="dialog"
            aria-expanded={isComputersOpen}
            endContent={<Icon icon={ChevronDown} size="sm" />}
            xstyle={styles.name}
            onClick={() => onComputersOpenChange(true)}
          >
            <Text size="lg" maxLines={1}>
              {connection.hostName}
            </Text>
          </Button>
          <Text type="supporting" color="secondary" xstyle={styles.state}>
            {connectionLabel(connection)}
          </Text>
        </HStack>
      }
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
      {connection.phase === "pairing" && (
        <Banner
          status="info"
          container="section"
          title={`Waiting for ${connection.hostName} to accept`}
          description="Allow this phone on your computer, in Settings > Connectivity."
        />
      )}
      {connection.phase === "offline" && (
        <Banner
          status="warning"
          container="section"
          title={`Not connected to ${connection.hostName}`}
          description={connection.detail}
          endContent={
            <Button
              variant="secondary"
              size="sm"
              label="Connect"
              onClick={onConnect}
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
            startContent: <ThreadStatusIcon status={row.status} />,
            description: [THREAD_STATUS[row.status].label, row.projectName]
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
      <ComputersSheet
        isOpen={isComputersOpen}
        onOpenChange={onComputersOpenChange}
        computers={computers}
        currentId={current.id}
        onSelect={onSelectComputer}
        onAdd={onAddComputer}
      />
    </MobileScreen>
  );
}
