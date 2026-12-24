import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";
import type { ContextUsageProps } from "../composer/ContextUsage";
import { AttachSheet } from "./AttachSheet";
import { MessageOptionsSheet } from "./MessageOptionsSheet";
import { ModelsSheet } from "./ModelsSheet";

/** What a message box opens, over whichever screen it's on. */
export type MessageSheet =
  | "attach"
  | "options"
  // Opened from the options.
  | "models";

export interface MessageSheetsProps {
  sheet: string | null;
  // Null closes the one that's open.
  onSheetChange: (sheet: MessageSheet | null) => void;
  // Null until the computer has said.
  options: ComposeOptions | null;
  onPick: (pick: ComposePick) => void;
  // As `ModelsSheet` has them.
  models: readonly AgentModels[] | null;
  modelsError: string | null;
  onReloadModels: () => void;
  usage: ContextUsageProps | null;
  onPickPhotos: () => void;
  onPickFiles: () => void;
  onMention: () => void;
}

// The message box's own sheets: what can go with a message, and who answers.
export function MessageSheets({
  sheet,
  onSheetChange,
  options,
  onPick,
  models,
  modelsError,
  onReloadModels,
  usage,
  onPickPhotos,
  onPickFiles,
  onMention,
}: MessageSheetsProps) {
  const sheetProps = (name: MessageSheet) => ({
    isOpen: sheet === name,
    onOpenChange: (isOpen: boolean) => {
      if (!isOpen && sheet === name) onSheetChange(null);
    },
  });
  return (
    <>
      <AttachSheet
        {...sheetProps("attach")}
        noImages={
          options?.refusesImages
            ? `${options.agent.name} doesn't accept images.`
            : undefined
        }
        onPickPhotos={onPickPhotos}
        onPickFiles={onPickFiles}
        onMention={() => {
          onSheetChange(null);
          onMention();
        }}
      />
      {options && (
        <>
          <MessageOptionsSheet
            {...sheetProps("options")}
            options={options}
            onPick={onPick}
            onOpenModels={() => onSheetChange("models")}
            usage={usage}
          />
          <ModelsSheet
            {...sheetProps("models")}
            agents={models}
            error={modelsError}
            onReload={onReloadModels}
            picked={options}
            onPick={(pick) => {
              onPick(pick);
              onSheetChange(null);
            }}
          />
        </>
      )}
    </>
  );
}
