import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { TextArea } from "@astryxdesign/core/TextArea";
import { EyeOff } from "lucide-react";
import { SettingsCard, SettingsRow } from "./SettingsCard";
import { useExcludeDraft } from "./useExcludeDraft";

/** What the patterns are: the phone's settings say the same. */
export function ExcludeHint() {
  return (
    <>
      Glob patterns, one per line, for paths the Files tab doesn't watch for
      changes, matched from the checkout's folder (or an absolute path):{" "}
      <Code size="inherit">*</Code> stays within a folder,{" "}
      <Code size="inherit">**</Code> spans any. Defaults to VS Code's{" "}
      <Code size="inherit">files.watcherExclude</Code>. Folders ignored by the
      checkout's <Code size="inherit">.gitignore</Code> aren't watched either.
    </>
  );
}

export function FilesSettings({
  watcherExclude: saved,
  onSave,
}: {
  watcherExclude: string[];
  /** Saves the list, rejecting with the message to show under the field when
   * a pattern isn't a valid glob. */
  onSave: (patterns: string[]) => Promise<void>;
}) {
  const { text, error, isDefault, onChange, onBlur, reset } = useExcludeDraft(
    saved,
    onSave,
  );

  return (
    <VStack gap={5}>
      <SettingsCard title="File watcher">
        <SettingsRow
          title="Excluded from watching"
          icon={EyeOff}
          description={<ExcludeHint />}
          detail={
            <VStack gap={2}>
              <TextArea
                label="Excluded from watching"
                isLabelHidden
                size="sm"
                width="100%"
                rows={6}
                value={text}
                placeholder="**/node_modules/**"
                hasSpellCheck={false}
                autoComplete="off"
                status={error ? { type: "error", message: error } : undefined}
                onChange={onChange}
                onBlur={onBlur}
              />
              <HStack>
                <Button
                  variant="ghost"
                  size="sm"
                  label="Reset"
                  isDisabled={isDefault}
                  onClick={reset}
                />
              </HStack>
            </VStack>
          }
        />
      </SettingsCard>
    </VStack>
  );
}
