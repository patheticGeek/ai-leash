import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { TextArea } from "@astryxdesign/core/TextArea";
import { EyeOff, FileCode } from "lucide-react";
import type { PreferencesProps } from "./preferencesProps";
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
  values,
  onChange,
  watcherExclude: saved,
  onSave,
}: PreferencesProps<"htmlOpensAs"> & {
  watcherExclude: string[];
  /** Saves the list, rejecting with the message to show under the field when
   * a pattern isn't a valid glob. */
  onSave: (patterns: string[]) => Promise<void>;
}) {
  const exclude = useExcludeDraft(saved, onSave);

  return (
    <VStack gap={5}>
      <SettingsCard title="Opening files">
        <SettingsRow
          title="HTML files open by default as"
          icon={FileCode}
          description="Preview shows the page, with View source in its bar. Source opens the file in the editor, with a Preview button. A link to particular lines always opens Source."
          control={
            <SegmentedControl
              label="HTML files open by default as"
              size="sm"
              value={values.htmlOpensAs}
              onChange={(v) =>
                onChange({ htmlOpensAs: v === "source" ? "source" : "preview" })
              }
            >
              <SegmentedControlItem value="preview" label="Preview" />
              <SegmentedControlItem value="source" label="Source" />
            </SegmentedControl>
          }
        />
      </SettingsCard>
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
                value={exclude.text}
                placeholder="**/node_modules/**"
                hasSpellCheck={false}
                autoComplete="off"
                status={
                  exclude.error
                    ? { type: "error", message: exclude.error }
                    : undefined
                }
                onChange={exclude.onChange}
                onBlur={exclude.onBlur}
              />
              <HStack>
                <Button
                  variant="ghost"
                  size="sm"
                  label="Reset"
                  isDisabled={exclude.isDefault}
                  onClick={exclude.reset}
                />
              </HStack>
            </VStack>
          }
        />
      </SettingsCard>
    </VStack>
  );
}
