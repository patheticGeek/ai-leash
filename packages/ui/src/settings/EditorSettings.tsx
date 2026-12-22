import { DEFAULT_IDE_COMMAND } from "@ai-leash/core/workspace";
import { Code } from "@astryxdesign/core/Code";
import { VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { SquareCode } from "lucide-react";
import type { PreferencesProps } from "./preferencesProps";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";

export function EditorSettings({
  values,
  onChange,
}: PreferencesProps<"ideCommand">) {
  return (
    <VStack gap={5}>
      <SettingsCard title="Open in external editor">
        <SettingsRow
          title="Command"
          icon={SquareCode}
          description={
            <>
              Any launcher on your PATH, with optional flags, such as{" "}
              <Code size="inherit">zed</Code>,{" "}
              <Code size="inherit">cursor</Code> or{" "}
              <Code size="inherit">code -n</Code>. The project or worktree
              folder is added as the last argument.
            </>
          }
          control={
            <TextInput
              label="Editor command"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={values.ideCommand}
              placeholder={DEFAULT_IDE_COMMAND}
              hasSpellCheck={false}
              autoComplete="off"
              onChange={(ideCommand) => onChange({ ideCommand })}
            />
          }
        />
      </SettingsCard>
    </VStack>
  );
}
