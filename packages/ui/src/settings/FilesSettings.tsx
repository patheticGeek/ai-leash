import { DEFAULT_WATCHER_EXCLUDE } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { TextArea } from "@astryxdesign/core/TextArea";
import { EyeOff, FileCode } from "lucide-react";
import { useState } from "react";
import type { PreferencesProps } from "./preferencesProps";
import { SettingsCard, SettingsRow } from "./SettingsCard";

const toText = (patterns: string[]) => patterns.join("\n");

const toPatterns = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((p, i) => p === b[i]);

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
  // Edited as text and saved when the field loses focus: each save rebuilds
  // the file watcher, and Rust tidies the list (trims, drops blank lines),
  // which would fight the cursor if it came back per keystroke.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function save(patterns: string[]) {
    if (sameList(patterns, saved)) {
      setDraft(null);
      setError(null);
      return;
    }
    onSave(patterns).then(
      () => {
        setDraft(null);
        setError(null);
      },
      (e) => setError(String(e)),
    );
  }

  const isDefault = sameList(saved, DEFAULT_WATCHER_EXCLUDE) && draft === null;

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
          description={
            <>
              Glob patterns, one per line, for paths the Files tab doesn't watch
              for changes, matched from the checkout's folder (or an absolute
              path): <Code size="inherit">*</Code> stays within a folder,{" "}
              <Code size="inherit">**</Code> spans any. Defaults to VS Code's{" "}
              <Code size="inherit">files.watcherExclude</Code>. Folders ignored
              by the checkout's <Code size="inherit">.gitignore</Code> aren't
              watched either.
            </>
          }
          detail={
            <VStack gap={2}>
              <TextArea
                label="Excluded from watching"
                isLabelHidden
                size="sm"
                width="100%"
                rows={6}
                value={draft ?? toText(saved)}
                placeholder="**/node_modules/**"
                hasSpellCheck={false}
                autoComplete="off"
                status={error ? { type: "error", message: error } : undefined}
                onChange={(text) => {
                  setDraft(text);
                  setError(null);
                }}
                onBlur={() => draft !== null && save(toPatterns(draft))}
              />
              <HStack>
                <Button
                  variant="ghost"
                  size="sm"
                  label="Reset"
                  isDisabled={isDefault}
                  onClick={() => save(DEFAULT_WATCHER_EXCLUDE)}
                />
              </HStack>
            </VStack>
          }
        />
      </SettingsCard>
    </VStack>
  );
}
