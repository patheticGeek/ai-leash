import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Bug, Fingerprint } from "lucide-react";
import type { PreferencesProps } from "./preferencesProps";
import { SettingsCard, SettingsRow } from "./SettingsCard";

export function DebugSettings({
  values,
  onChange,
}: PreferencesProps<"debugModeEnabled" | "debugShowIds">) {
  return (
    <VStack gap={5}>
      <SettingsCard title="Debug mode">
        <SettingsRow
          title="Debug mode"
          icon={Bug}
          description="Adds a bug button to the top bar that opens the live ACP Events panel: every request, response, notification and error on every thread's agent connection. Events are kept in memory only while this is on."
          control={
            <Switch
              label="Debug mode"
              isLabelHidden
              value={values.debugModeEnabled}
              onChange={(debugModeEnabled) => onChange({ debugModeEnabled })}
            />
          }
        />
        <SettingsRow
          title="Show IDs in the top bar"
          icon={Fingerprint}
          description="The current project, thread and ACP session ids, as project / thread / session, for bug reports."
          control={
            <Switch
              label="Show IDs in the top bar"
              isLabelHidden
              value={values.debugShowIds}
              onChange={(debugShowIds) => onChange({ debugShowIds })}
            />
          }
        />
      </SettingsCard>
    </VStack>
  );
}
