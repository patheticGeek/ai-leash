import type { ActionSummary } from "@ai-leash/core/types";
import { runState } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { ButtonGroup } from "@astryxdesign/core/ButtonGroup";
import {
  DropdownMenu,
  DropdownMenuItem,
} from "@astryxdesign/core/DropdownMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown } from "lucide-react";
import { RunIcon } from "./RunIcon";

const styles = stylex.create({
  group: { flexShrink: 0 },
  // A long action name truncates instead of crowding the title.
  current: { minWidth: 0, maxWidth: "10rem" },
  // Stock Button variants have no warning/error fill, so the state shows as
  // a token-coloured label and icon only — no dot (see `runState`).
  running: { color: colorVars["--color-text-warning"] },
  failed: { color: colorVars["--color-text-error"] },
});

// The action last run in this checkout (persisted by the backend, so it
// survives a stop or app restart) is "current" and shown on the collapsed
// button; falls back to the first action defined when none has ever been run
// or the last-run one was deleted.
function pickCurrent(actions: readonly ActionSummary[]): ActionSummary | null {
  return actions.find((a) => a.lastRun) ?? actions[0] ?? null;
}

export interface ActionsSplitButtonProps {
  actions: readonly ActionSummary[];
  // Runs it, or stops it while it runs. The button spins until it resolves.
  onToggle: (action: ActionSummary) => Promise<void>;
}

// The top bar's shortcut for the Actions tab (`ActionsPanel`): a split button
// showing the last-ran action (or the first one, if none has run yet) that
// starts/stops it on click, plus a dropdown for jumping to any other
// action without having to open the side panel, amber while one of those runs.
// Nothing without Actions.
export function ActionsSplitButton({
  actions,
  onToggle,
}: ActionsSplitButtonProps) {
  const current = pickCurrent(actions);
  if (!current) return null;

  const rest = actions.filter((a) => a.id !== current.id);
  const state = runState(current);
  // Only the menu shows these, so its button goes amber and names them.
  const running = rest.filter((a) => a.running).map((a) => a.name);
  const restLabel =
    running.length > 0
      ? `Other actions: ${running.join(", ")} running`
      : "Other actions";

  // Running: amber Stop + amber label. Failed: red Play + red label, exit
  // code in the tooltip. Idle/stopped/exited cleanly: plain Play.
  const currentTooltip = current.running
    ? `${current.name} is running — click to stop`
    : state.failed
      ? `${current.name} exited with code ${current.exitCode} — click to run again`
      : `Run ${current.name}`;

  return (
    <ButtonGroup label="Actions" size="sm" xstyle={styles.group}>
      <Button
        size="sm"
        label={current.name}
        icon={<RunIcon action={current} />}
        // `clickAction` shows the stock spinner while the run/stop call is
        // in flight — the "starting" state, before `run://status` lands.
        clickAction={() => onToggle(current)}
        tooltip={currentTooltip}
        xstyle={[
          styles.current,
          current.running && styles.running,
          !current.running && state.failed && styles.failed,
        ]}
      />
      {rest.length > 0 && (
        <DropdownMenu
          placement="below"
          alignment="end"
          menuWidth="14rem"
          renderTrigger={(triggerProps) => (
            <IconButton
              {...triggerProps}
              size="sm"
              label={restLabel}
              tooltip={restLabel}
              icon={
                <Icon
                  icon={ChevronDown}
                  size="sm"
                  color={running.length > 0 ? "warning" : undefined}
                />
              }
            />
          )}
        >
          {rest.map((action) => (
            <DropdownMenuItem
              key={action.id}
              icon={<RunIcon action={action} />}
              label={action.name}
              onClick={() => void onToggle(action)}
            />
          ))}
        </DropdownMenu>
      )}
    </ButtonGroup>
  );
}
