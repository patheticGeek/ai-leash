import type { BoardEpic } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  ModalSection,
  TaskFieldRow,
  type TaskFields,
} from "../board/taskModal";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import {
  type TaskAgentPicks,
  TaskAgentRows,
  type TaskAgentSheet,
  TaskAgentSheets,
} from "./TaskAgent";

export interface NewTaskDraft extends TaskFields {
  title: string;
  description: string;
  // It's started as soon as it's there.
  startsNow: boolean;
}

export interface NewTaskScreenProps {
  connection: MobileConnection;
  projectName: string;
  draft: NewTaskDraft;
  onChange: (changes: Partial<NewTaskDraft>) => void;
  epics: BoardEpic[];
  picks: TaskAgentPicks;
  // Why none can be made from here.
  cannotCreate?: string;
  isCreating: boolean;
  error: string | null;
  onDismissError: () => void;
  onCreate: () => void;
  sheet: TaskAgentSheet | null;
  // Null closes the one that's open.
  onSheetChange: (sheet: TaskAgentSheet | null) => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// A task for the board: only its title is needed.
export function NewTaskScreen({
  connection,
  projectName,
  draft,
  onChange,
  epics,
  picks,
  cannotCreate,
  isCreating,
  error,
  onDismissError,
  onCreate,
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
}: NewTaskScreenProps) {
  const { title, description, startsNow, ...fields } = draft;
  // Nothing starts in Done.
  const canStart = draft.status !== "done";
  return (
    <MobileScreen
      title="New task"
      subtitle={projectName}
      onBack={onBack}
      padding={0}
      end={
        <Button
          variant="primary"
          size="lg"
          label={isCreating ? "Creating…" : "Create"}
          isDisabled={!title.trim() || isCreating || cannotCreate !== undefined}
          onClick={onCreate}
        />
      }
      footer={
        cannotCreate && (
          <Text type="supporting" color="secondary" justify="center">
            {cannotCreate}
          </Text>
        )
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      <VStack gap={5} padding={4}>
        {error && (
          <Banner
            status="error"
            collapsible={false}
            title="Couldn't create the task"
            description={error}
            isDismissable
            onDismiss={onDismissError}
          />
        )}
        <VStack gap={3}>
          <TextInput
            label="Title"
            isLabelHidden
            size="lg"
            width="100%"
            placeholder="Title"
            hasAutoFocus={!title}
            value={title}
            onChange={(next) => onChange({ title: next })}
          />
          <TaskFieldRow
            value={fields}
            onChange={onChange}
            epics={epics}
            canClearPriority
            size="lg"
          />
        </VStack>
        <TextArea
          label="Description"
          isLabelHidden
          size="lg"
          width="100%"
          rows={8}
          placeholder="What should the agent do? Markdown works."
          value={description}
          onChange={(next) => onChange({ description: next })}
        />
        <ModalSection title="Agent">
          <TaskAgentRows picks={picks} onOpen={onSheetChange} />
        </ModalSection>
        <Switch
          label="Start it right away"
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
          value={startsNow && canStart}
          isDisabled={!canStart}
          onChange={(next) => onChange({ startsNow: next })}
        />
      </VStack>
      <TaskAgentSheets
        picks={picks}
        sheet={sheet}
        onSheetChange={onSheetChange}
      />
    </MobileScreen>
  );
}
