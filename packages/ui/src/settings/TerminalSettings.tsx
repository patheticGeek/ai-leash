import {
  DEFAULT_TERMINAL_SCROLLBACK,
  TERMINAL_SCROLLBACK_CHOICES,
} from "@ai-leash/core/workspace";
import { Selector } from "@astryxdesign/core/Selector";
import { VStack } from "@astryxdesign/core/Stack";
import { ScrollText } from "lucide-react";
import type { PreferencesProps } from "./preferencesProps";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";

const SCROLLBACK_OPTIONS = TERMINAL_SCROLLBACK_CHOICES.map((n) => ({
  value: String(n),
  label: `${n.toLocaleString()} lines${n === DEFAULT_TERMINAL_SCROLLBACK ? " (default)" : ""}`,
}));

export function TerminalSettings({
  values,
  onChange,
}: PreferencesProps<"terminalScrollbackLines">) {
  const scrollback = values.terminalScrollbackLines;
  // A value from outside the list (an older build, a hand-edited file)
  // still shows as itself.
  const options = SCROLLBACK_OPTIONS.some((o) => o.value === String(scrollback))
    ? SCROLLBACK_OPTIONS
    : [
        ...SCROLLBACK_OPTIONS,
        {
          value: String(scrollback),
          label: `${scrollback.toLocaleString()} lines`,
        },
      ];

  return (
    <VStack gap={5}>
      <SettingsCard title="Output">
        <SettingsRow
          title="Scrollback"
          icon={ScrollText}
          description="Lines each terminal keeps above its screen. The same number is saved, so a terminal shows them again after a restart. Changes apply to open terminals too."
          control={
            <Selector
              label="Scrollback"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={String(scrollback)}
              onChange={(v) =>
                v && onChange({ terminalScrollbackLines: Number(v) })
              }
              options={options}
            />
          }
        />
      </SettingsCard>
    </VStack>
  );
}
