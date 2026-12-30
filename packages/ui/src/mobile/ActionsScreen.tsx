import type { Action } from "@ai-leash/core/types";
import { runState } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { CircleArrowUp, Ellipsis, Play, Plus, Square, Zap } from "lucide-react";
import { type ReactNode, useState } from "react";
import { NO_ACTIONS } from "../panels/actionsText";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { AccessLine } from "./AccessLine";
import { ActionFormSheet, ActionMenuSheet } from "./ActionSheets";
import type { ActionsSheet } from "./actionsTool";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { PhoneRows } from "./PhoneRows";
import type { OnSheetChange } from "./PhoneSheet";
import { useCloseWhen } from "./useCloseWhen";

export interface ActionsScreenProps {
  connection: MobileConnection;
  // Whose checkout it is: a thread's title, or a project's name.
  subtitle: string;
  // Why this computer has nothing to show here at all.
  cannotOpen?: string;
  // Why they can't be run, added or changed from this phone.
  cannotChange?: string;
  // Undefined until they're known.
  actions: readonly Action[] | undefined;
  // Why there are none, or none newer.
  error: string | null;
  onReload: () => void;
  onOpenOutput: (action: Action) => void;
  // Runs it, or stops it while it runs.
  onToggle: (action: Action) => void;
  /** `id` is null for a new one. Rejects when it can't be saved, which the app
   * says why. */
  onSave: (id: string | null, name: string, command: string) => Promise<void>;
  onDelete: (action: Action) => void;
  sheet: ActionsSheet | null;
  onSheetChange: OnSheetChange<ActionsSheet>;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

/** How its current or last run stands, as the desktop's dot says it. */
function RunStatusDot({ action }: { action: Action }) {
  const { tone, label, isRunning } = runState(action);
  return <StatusDot variant={tone} isPulsing={isRunning} label={label} />;
}

// A checkout's Actions on the phone: the desktop's Actions tab, a row each.
export function ActionsScreen({
  connection,
  subtitle,
  cannotOpen,
  cannotChange,
  actions,
  error,
  onReload,
  onOpenOutput,
  onToggle,
  onSave,
  onDelete,
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
}: ActionsScreenProps) {
  // Which of them the menu and the form are about.
  const [ofId, setOfId] = useState<string | null>(null);
  // Another one's form starts over.
  const [forms, setForms] = useState(0);
  const about = actions?.find((a) => a.id === ofId) ?? null;
  const isAbout = sheet === "menu" || sheet === "edit";
  useCloseWhen(isAbout && !about, () => onSheetChange(null, true));
  const canChange = !cannotChange && !cannotOpen;
  const add = () => {
    setOfId(null);
    setForms((n) => n + 1);
    onSheetChange("add");
  };

  let body: ReactNode;
  if (cannotOpen) {
    body = (
      <PanelEmptyState
        icon={CircleArrowUp}
        title="No actions to show"
        description={cannotOpen}
      />
    );
  } else if (actions && actions.length > 0) {
    body = (
      <PhoneRows
        label="Actions"
        onActivate={(id) => {
          const action = actions.find((a) => a.id === id);
          if (action) onOpenOutput(action);
        }}
        rows={actions.map((action) => {
          const { label, isRunning } = runState(action);
          return {
            id: action.id,
            label: `${action.name}, ${label}`,
            title: action.name,
            description: action.command,
            descriptionLines: 1,
            startContent: <RunStatusDot action={action} />,
            buttons: canChange
              ? [
                  {
                    label: isRunning ? "Stop action" : "Run action",
                    icon: isRunning ? Square : Play,
                    onClick: () => onToggle(action),
                  },
                  {
                    label: `${action.name} options`,
                    icon: Ellipsis,
                    onClick: () => {
                      setOfId(action.id);
                      onSheetChange("menu");
                    },
                  },
                ]
              : undefined,
          };
        })}
      />
    );
  } else if (actions) {
    body = (
      <PanelEmptyState icon={Zap} title="No actions" description={NO_ACTIONS} />
    );
  } else if (error) {
    body = (
      <PanelErrorState
        title="Couldn't load actions"
        error={error}
        onRetry={onReload}
      />
    );
  } else if (connection.phase !== "offline") {
    body = <PanelSkeletonRows />;
  }

  return (
    <MobileScreen
      title="Actions"
      subtitle={subtitle}
      onBack={onBack}
      padding={0}
      footer={
        !cannotOpen &&
        (cannotChange ? (
          <AccessLine
            reason={cannotChange}
            isOpen={sheet === "access"}
            onOpenChange={(isOpen) => onSheetChange(isOpen ? "access" : null)}
          />
        ) : (
          <Button
            variant="secondary"
            size="lg"
            width="100%"
            label="Add action"
            icon={<Icon icon={Plus} size="md" />}
            isDisabled={actions === undefined}
            onClick={add}
          />
        ))
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {actions && error && (
        <Banner
          status="warning"
          container="section"
          collapsible={false}
          title="This may be out of date"
          description={error}
        />
      )}
      {body}
      <ActionMenuSheet
        action={about}
        isOpen={sheet === "menu" && about !== null}
        onClose={() => onSheetChange(null)}
        onToggle={() => {
          if (!about) return;
          // Running it leads to its output, which takes the menu's place.
          if (runState(about).isRunning) onSheetChange(null);
          onToggle(about);
        }}
        onOpenOutput={() => about && onOpenOutput(about)}
        onEdit={() => {
          setForms((n) => n + 1);
          onSheetChange("edit");
        }}
        onDelete={() => {
          onSheetChange(null);
          if (about) onDelete(about);
        }}
      />
      <ActionFormSheet
        key={forms}
        // What it starts with is read as it's mounted, which is before it
        // opens.
        action={sheet === "add" ? null : about}
        isOpen={sheet === "add" || (sheet === "edit" && about !== null)}
        // With the menu under it.
        onClose={() => onSheetChange(null, true)}
        onSave={onSave}
      />
    </MobileScreen>
  );
}
