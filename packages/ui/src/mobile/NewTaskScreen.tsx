import type { BoardEpic } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { TaskFields } from "../board/taskModal";
import { AccessLine } from "./AccessLine";
import type { NewTaskSheet } from "./boardSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { OptionsSheet } from "./OptionsSheet";
import { PhoneDivider, PhoneSection, SwitchRow } from "./PhoneRows";
import type { OnSheetChange } from "./PhoneSheet";
import { type TaskAgentPicks, TaskAgentRows } from "./TaskAgent";
import { TaskFieldRows, TaskFieldSheets } from "./TaskFields";

const styles = stylex.create({
  text: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlockStart: spacingVars["--spacing-4"],
  },
  rows: { paddingBlockEnd: spacingVars["--spacing-6"] },
});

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
  sheet: NewTaskSheet | null;
  onSheetChange: OnSheetChange<NewTaskSheet>;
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
      footer={
        cannotCreate ? (
          <AccessLine
            reason={cannotCreate}
            isOpen={sheet === "access"}
            onOpenChange={(isOpen) => onSheetChange(isOpen ? "access" : null)}
          />
        ) : (
          <Button
            variant="primary"
            size="lg"
            width="100%"
            label={isCreating ? "Creating…" : "Create task"}
            isDisabled={!title.trim() || isCreating}
            onClick={onCreate}
          />
        )
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      <VStack gap={2} xstyle={styles.rows}>
        <VStack gap={4} xstyle={styles.text}>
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
          <TextInput
            label="Title"
            width="100%"
            hasAutoFocus={!title}
            value={title}
            onChange={(next) => onChange({ title: next })}
          />
          <TextArea
            label="Description"
            width="100%"
            rows={5}
            placeholder="What should the agent do? Markdown works."
            value={description}
            onChange={(next) => onChange({ description: next })}
          />
        </VStack>
        <TaskFieldRows value={fields} epics={epics} onOpen={onSheetChange} />
        <PhoneDivider />
        <PhoneSection title="Agent">
          <TaskAgentRows picks={picks} onOpen={onSheetChange} />
        </PhoneSection>
        <PhoneDivider />
        <SwitchRow
          label="Start it right away"
          value={startsNow && canStart}
          isDisabled={!canStart}
          onChange={(next) => onChange({ startsNow: next })}
        />
      </VStack>
      <TaskFieldSheets
        sheet={sheet}
        onClose={() => onSheetChange(null, true)}
        value={fields}
        onChange={(patch) => {
          onChange(patch);
          onSheetChange(null, true);
        }}
        epics={epics}
        canClearPriority
      />
      <OptionsSheet {...picks} sheet={sheet} onSheetChange={onSheetChange} />
    </MobileScreen>
  );
}
