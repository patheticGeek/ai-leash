import type { UpdateNotice } from "@ai-leash/core/releases";
import type {
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "@ai-leash/core/remote";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, MessagesSquare, Settings } from "lucide-react";
import { PanelEmptyState, PanelSkeletonRows } from "../panels/PanelStates";
import { DevBadge, UpdateBanner } from "./AppUpdate";
import { ComputersSheet } from "./ComputersSheet";
import {
  connectionLabel,
  type MobileComputer,
  type MobileConnection,
} from "./computers";
import { MobileScreen } from "./MobileScreen";
import { ThreadLists, type ThreadListsProps } from "./ThreadLists";
import { threadLists } from "./threadRows";

const styles = stylex.create({
  // A long name is cut short, never the state next to it.
  name: { minWidth: 0 },
  state: { flexShrink: 0 },
});

export interface ThreadsScreenProps extends Omit<ThreadListsProps, "lists"> {
  computers: readonly MobileComputer[];
  // The one whose threads these are.
  current: MobileComputer;
  // The sheet to switch between them.
  isComputersOpen: boolean;
  onComputersOpenChange: (isOpen: boolean) => void;
  onSelectComputer: (id: string) => void;
  onAddComputer: () => void;
  projects: readonly RemoteProject[];
  threads: readonly RemoteThread[];
  prompts: readonly RemotePrompt[];
  onOpenSettings: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
  // When the app is behind enough for a banner.
  update?: UpdateNotice;
  // Milliseconds since the epoch, for how long the update's been out.
  now?: number;
  onUpdate?: () => void;
  // A build from source: it's never asked to update.
  isDevBuild?: boolean;
}

function offlineTitle({ hostName, outdated }: MobileConnection): string {
  switch (outdated) {
    case "phone":
      return "Update AI Leash on your phone";
    case "computer":
      return "Update AI Leash on your computer";
    default:
      return `Not connected to ${hostName}`;
  }
}

// The phone's main screen: one computer's projects and threads, and how each
// one is.
export function ThreadsScreen({
  computers,
  current,
  isComputersOpen,
  onComputersOpenChange,
  onSelectComputer,
  onAddComputer,
  projects,
  threads,
  prompts,
  onOpenSettings,
  onRetry,
  onConnect,
  update,
  now = 0,
  onUpdate,
  isDevBuild = false,
  ...listProps
}: ThreadsScreenProps) {
  const { connection } = current;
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
        <HStack gap={1} align="center">
          {isDevBuild && <DevBadge />}
          <IconButton
            variant="ghost"
            size="lg"
            label="Settings"
            icon={<Settings size={20} />}
            onClick={onOpenSettings}
          />
        </HStack>
      }
    >
      {update && onUpdate && (
        <UpdateBanner notice={update} now={now} onUpdate={onUpdate} />
      )}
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
          title={offlineTitle(connection)}
          description={
            connection.outdated
              ? `This version doesn't work with the one on ${connection.outdated === "phone" ? connection.hostName : "your phone"}.`
              : connection.detail
          }
          endContent={
            <Button
              variant="secondary"
              size="sm"
              label={connection.outdated ? "Try again" : "Connect"}
              onClick={onConnect}
            />
          }
        />
      )}
      {projects.length + threads.length > 0 ? (
        <ThreadLists
          lists={threadLists({ projects, threads, prompts }, listProps.view)}
          {...listProps}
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
