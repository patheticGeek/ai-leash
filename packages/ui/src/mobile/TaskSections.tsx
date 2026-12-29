import type { BoardTask } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { permissionName } from "./messageOptions";
import type { OptionPage } from "./messageSheets";
import { PhoneFacts } from "./PhoneFacts";
import { PhoneNote, PhoneSection } from "./PhoneRows";
import { type TaskAgentPicks, TaskAgentRows } from "./TaskAgent";
import type { TaskRunsWith } from "./TaskScreen";

const styles = stylex.create({
  text: { paddingInline: spacingVars["--spacing-4"] },
});

// The desktop task dialogs' rail, under what a task is.

/** What isn't rows, in line with them. */
export const TextSection = ({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <PhoneSection title={title} end={action}>
    <VStack gap={4} xstyle={styles.text}>
      {children}
    </VStack>
  </PhoneSection>
);

/** Who is to work on a task, until it's started. */
export function TaskThreadPicks({
  picks,
  isDisabled,
  onOpen,
}: {
  picks: TaskAgentPicks;
  isDisabled?: boolean;
  onOpen: (page: OptionPage) => void;
}) {
  return (
    <PhoneSection title="Task thread">
      <TaskAgentRows picks={picks} isDisabled={isDisabled} onOpen={onOpen} />
      <PhoneNote>
        Unset values use Settings &gt; Threads &gt; Task thread defaults.
      </PhoneNote>
    </PhoneSection>
  );
}

/** What its thread runs with. */
export function TaskThreadFacts({
  runsWith: { agent, model, effort, mode, permission },
}: {
  runsWith: TaskRunsWith;
}) {
  const orDefault = (value: string | undefined) =>
    value || <Text color="secondary">Default</Text>;
  return (
    <PhoneSection title="Task thread">
      <PhoneFacts
        label="Task thread"
        facts={[
          { name: "Agent", value: orDefault(agent.name) },
          { name: "Model", value: orDefault(model) },
          { name: "Effort", value: orDefault(effort) },
          {
            name: "Permission",
            value: orDefault(mode ?? permissionName(permission)),
          },
        ]}
      />
    </PhoneSection>
  );
}

/** Where its thread works: still to come (`runsWith` null), or as it is. */
export function TaskCheckoutFacts({
  runsWith,
  isShared,
}: {
  runsWith: TaskRunsWith | null;
  // The project isn't a git repository: its tasks share its one folder.
  isShared: boolean;
}) {
  const toCome = (text: string) => <Text color="secondary">{text}</Text>;
  return (
    <PhoneSection title="Checkout">
      <PhoneFacts
        label="Checkout"
        facts={[
          {
            name: "Worktree",
            value: runsWith
              ? (runsWith.worktree ?? "Project checkout")
              : toCome(
                  isShared ? "None — shares the project's" : "Created on start",
                ),
            copyText: runsWith?.checkoutPath,
          },
          ...(isShared
            ? []
            : [
                {
                  name: "Branch",
                  value: runsWith
                    ? (runsWith.branch ?? toCome("Detached"))
                    : toCome("Created on start"),
                  copyText: runsWith?.branch,
                },
              ]),
        ]}
      />
    </PhoneSection>
  );
}

/** When it was made, started and finished. */
export function TaskTimes({
  task: { createdAt, startedAt, completedAt, isDropped },
}: {
  task: BoardTask;
}) {
  const at = (time: number | undefined) =>
    time !== undefined && (
      <Timestamp
        value={time}
        format="date_time"
        type="body"
        color="primary"
        hasTooltip={false}
      />
    );
  return (
    <PhoneSection title="Details">
      <PhoneFacts
        label="Details"
        facts={[
          { name: "Created", value: at(createdAt) },
          { name: "Started", value: at(startedAt) },
          {
            name: isDropped ? "Dropped" : "Finished",
            value: at(completedAt),
          },
        ]}
      />
    </PhoneSection>
  );
}
