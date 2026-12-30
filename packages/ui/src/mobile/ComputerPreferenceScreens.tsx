import type { PickedWorktrees } from "@ai-leash/core/types";
import { DEFAULT_IDE_COMMAND } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { TimerReset } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  isPickedWorktrees,
  PICKED_WORKTREE_DESCRIPTION,
  PICKED_WORKTREE_OPTIONS,
  PICKED_WORKTREE_TITLE,
} from "../board/worktreeText";
import { PanelSkeletonRows } from "../panels/PanelStates";
import { EditorCommandHint } from "../settings/EditorSettings";
import { ExcludeHint } from "../settings/FilesSettings";
import { panelConfig } from "../settings/settingsCatalog";
import { AUTO_RESUME_DESCRIPTION } from "../settings/ThreadSettings";
import { useExcludeDraft } from "../settings/useExcludeDraft";
import { ComputerPageFrame } from "./ComputerPageFrame";
import { type ComputerPageProps, canChange } from "./computerPages";
import { PhoneNote, PhoneSection, RadioRows, SwitchRow } from "./PhoneRows";
import { SheetForm } from "./PhoneSheet";

// The pages of a computer's preferences. Each value is null until the computer
// has said.

/** Settings > Threads, of what's the computer's: the rest is each screen's. Its
 * line on the desktop names that rest, so it has none here. */
export function ComputerThreadsScreen({
  autoResumeOnLimit,
  pickedWorktrees,
  onPickedWorktreesChange,
  onChange,
  ...page
}: ComputerPageProps & {
  autoResumeOnLimit: boolean | null;
  // Left out: an older computer, which doesn't have it.
  pickedWorktrees?: PickedWorktrees;
  onPickedWorktreesChange: (pickedWorktrees: PickedWorktrees) => void;
  onChange: (autoResumeOnLimit: boolean) => void;
}) {
  return (
    <ComputerPageFrame {...page} title={panelConfig("thread").label}>
      {autoResumeOnLimit === null ? (
        <PanelSkeletonRows />
      ) : (
        <>
          <PhoneSection title="Usage limits">
            <SwitchRow
              label="Resume automatically when a limit resets"
              icon={TimerReset}
              description={AUTO_RESUME_DESCRIPTION}
              value={autoResumeOnLimit}
              isDisabled={!canChange(page)}
              onChange={onChange}
            />
          </PhoneSection>
          {pickedWorktrees && (
            <PhoneSection title={PICKED_WORKTREE_TITLE}>
              <RadioRows
                label={PICKED_WORKTREE_TITLE}
                rows={PICKED_WORKTREE_OPTIONS.map(({ value, label }) => ({
                  value,
                  name: label,
                  isDisabled: !canChange(page),
                }))}
                value={pickedWorktrees}
                onChange={(value) => {
                  if (isPickedWorktrees(value)) onPickedWorktreesChange(value);
                }}
              />
              <PhoneNote>{PICKED_WORKTREE_DESCRIPTION}</PhoneNote>
            </PhoneSection>
          )}
        </>
      )}
    </ComputerPageFrame>
  );
}

export function ComputerEditorScreen({
  ideCommand,
  onChange,
  ...page
}: ComputerPageProps & {
  ideCommand: string | null;
  onChange: (ideCommand: string) => void;
}) {
  const { label, description } = panelConfig("editor");
  // What's typed stays as it is until the field loses focus, whatever the
  // computer makes of it: each key saves it.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <ComputerPageFrame {...page} title={label} description={description}>
      {ideCommand === null ? (
        <PanelSkeletonRows />
      ) : (
        <PhoneSection title="Open in external editor">
          <SheetForm>
            <VStack gap={1}>
              <TextInput
                label="Command"
                width="100%"
                value={draft ?? ideCommand}
                placeholder={DEFAULT_IDE_COMMAND}
                isDisabled={!canChange(page)}
                hasSpellCheck={false}
                autoComplete="off"
                onChange={(next) => {
                  setDraft(next);
                  onChange(next);
                }}
                onBlur={() => setDraft(null)}
              />
              <Text type="supporting" color="secondary">
                <EditorCommandHint />
              </Text>
            </VStack>
          </SheetForm>
        </PhoneSection>
      )}
    </ComputerPageFrame>
  );
}

export function ComputerFilesScreen({
  watcherExclude,
  onSave,
  ...page
}: ComputerPageProps & {
  watcherExclude: string[] | null;
  // Rejects with why the list wasn't taken.
  onSave: (patterns: string[]) => Promise<void>;
}) {
  const { label, description } = panelConfig("files");
  return (
    <ComputerPageFrame {...page} title={label} description={description}>
      {watcherExclude === null ? (
        <PanelSkeletonRows />
      ) : (
        <ExcludeField
          saved={watcherExclude}
          isDisabled={!canChange(page)}
          onSave={onSave}
        />
      )}
    </ComputerPageFrame>
  );
}

function ExcludeField({
  saved,
  isDisabled,
  onSave,
}: {
  saved: string[];
  isDisabled: boolean;
  onSave: (patterns: string[]) => Promise<void>;
}) {
  const { text, error, isDefault, onChange, onBlur, reset } = useExcludeDraft(
    saved,
    onSave,
  );
  // Android's Back leaves the screen without the field losing focus first.
  const leave = useRef(onBlur);
  useEffect(() => {
    leave.current = onBlur;
  });
  useEffect(() => () => leave.current(), []);
  return (
    <PhoneSection title="File watcher">
      <SheetForm>
        <VStack gap={1}>
          <TextArea
            label="Excluded from watching"
            width="100%"
            rows={8}
            value={text}
            placeholder="**/node_modules/**"
            isDisabled={isDisabled}
            hasSpellCheck={false}
            autoComplete="off"
            status={error ? { type: "error", message: error } : undefined}
            onChange={onChange}
            onBlur={onBlur}
          />
          <Text type="supporting" color="secondary">
            <ExcludeHint />
          </Text>
        </VStack>
        <Button
          variant="secondary"
          size="lg"
          label="Reset"
          isDisabled={isDisabled || isDefault}
          onClick={reset}
        />
      </SheetForm>
    </PhoneSection>
  );
}
