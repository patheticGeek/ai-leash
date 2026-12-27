import { Selector } from "@astryxdesign/core/Selector";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Bot, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";
import {
  THREAD_DEFAULT_ROLES,
  type ThreadDefaultRole,
} from "./settingsCatalog";

export const DEFAULT_AGENT_DESCRIPTION =
  "The agent a new thread starts on unless you pick another.";

/** The default agent and the per-thread-type defaults: Settings > Agents, under
 * the agent list, and the first-run setup's Thread step. */
export function NewThreadsCards({
  agents,
  defaultId,
  onMakeDefault,
  renderRole,
}: {
  /** The agents that can run, in order. */
  agents: { id: string; name: string }[];
  /** The one a thread starts on when nothing picks one; "" with none. */
  defaultId: string;
  onMakeDefault: (id: string) => void;
  /** One kind of thread's row (`ThreadDefaultsRow`). */
  renderRole: (role: ThreadDefaultRole) => ReactNode;
}) {
  return (
    <>
      <SettingsCard title="New threads">
        <SettingsRow
          title="Default agent"
          icon={Bot}
          description={DEFAULT_AGENT_DESCRIPTION}
          control={
            <Selector
              label="Default agent"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={defaultId}
              placeholder="Add an agent first"
              onChange={(v) => v && onMakeDefault(v)}
              options={agents.map((a) => ({ value: a.id, label: a.name }))}
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="Default model, effort and permission level">
        {THREAD_DEFAULT_ROLES.map(renderRole)}
      </SettingsCard>
    </>
  );
}

/** One kind of thread's defaults: the message box's own pickers (`pickers`),
 * with a `note` under them saying what an unpicked one falls back to. */
export function ThreadDefaultsRow({
  title,
  description,
  isLoading,
  pickers,
  note,
}: {
  title: string;
  description: string;
  /** The agents' models are being read. */
  isLoading: boolean;
  pickers: ReactNode;
  note?: string;
}) {
  return (
    <SettingsRow
      title={title}
      icon={Sparkles}
      description={description}
      detail={
        isLoading ? (
          <HStack gap={2} vAlign="center">
            <Spinner size="sm" aria-label="Loading models" />
            <Text type="supporting" size="xsm" color="secondary">
              Loading models…
            </Text>
          </HStack>
        ) : (
          <VStack gap={2}>
            <HStack gap={1}>{pickers}</HStack>
            {note != null && (
              <Text type="supporting" size="xsm" color="secondary">
                {note}
              </Text>
            )}
          </VStack>
        )
      }
    />
  );
}
