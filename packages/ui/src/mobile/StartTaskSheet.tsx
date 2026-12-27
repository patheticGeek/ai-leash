import { effortForSize } from "@ai-leash/core/board";
import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Play } from "lucide-react";
import type { OptionPage } from "./messageSheets";
import { OptionsSheet } from "./OptionsSheet";
import { PhoneDivider, PhoneNote, PhoneSection, SwitchRow } from "./PhoneRows";
import { type OnSheetChange, SheetForm } from "./PhoneSheet";
import { type TaskAgentPicks, TaskAgentRows } from "./TaskAgent";

export interface StartingTask {
  picks: TaskAgentPicks;
  // The user goes to its thread once it has started.
  opensThread: boolean;
  onOpensThreadChange: (opensThread: boolean) => void;
  isStarting: boolean;
  // Why it didn't.
  error: string | null;
  onStart: () => void;
}

export interface StartTaskSheetProps extends StartingTask {
  // Whichever is open on the screen: closed when it's none of its pages.
  sheet: string | null;
  onSheetChange: OnSheetChange<OptionPage>;
  task: BoardTask;
}

// How to start a task, asked by its card's Start as on the desktop: who works
// on it, from what's set for the task.
export function StartTaskSheet({
  sheet,
  onSheetChange,
  task,
  picks,
  opensThread,
  onOpensThreadChange,
  isStarting,
  error,
  onStart,
}: StartTaskSheetProps) {
  const sizeEffort = effortForSize(task.size);
  return (
    <OptionsSheet
      sheet={sheet}
      onSheetChange={onSheetChange}
      options={picks.options}
      onPick={picks.onPick}
      models={picks.models}
      modelsError={picks.modelsError}
      onReloadModels={picks.onReloadModels}
      first={{
        name: "start",
        title: `Start ${taskLabel(task.number)}`,
        content: (
          <>
            <PhoneNote>{task.title}</PhoneNote>
            <PhoneNote>
              The task gets its own thread, which starts working on it straight
              away. In a git repository it also gets its own worktree, on a new
              task/{task.number}-… branch.
            </PhoneNote>
            <PhoneSection title="Agent">
              <TaskAgentRows
                picks={picks}
                isDisabled={isStarting}
                onOpen={onSheetChange}
              />
              <PhoneNote>
                Default choices use saved task values, then Settings &gt;
                Threads &gt; Task thread.
              </PhoneNote>
              {!picks.agent.effort && sizeEffort && (
                <PhoneNote>
                  The native agent uses {sizeEffort} effort for a task this size
                  unless you pick otherwise.
                </PhoneNote>
              )}
            </PhoneSection>
            <PhoneDivider />
            <SwitchRow
              label="Open its thread after starting"
              value={opensThread}
              onChange={onOpensThreadChange}
            />
            <SheetForm>
              {error && (
                <Banner
                  status="error"
                  collapsible={false}
                  title="Couldn't start the task"
                  description={error}
                />
              )}
              <Button
                variant="primary"
                size="lg"
                width="100%"
                label={isStarting ? "Starting…" : "Start"}
                icon={<Icon icon={Play} size="md" />}
                isDisabled={isStarting}
                onClick={onStart}
              />
            </SheetForm>
          </>
        ),
      }}
    />
  );
}
