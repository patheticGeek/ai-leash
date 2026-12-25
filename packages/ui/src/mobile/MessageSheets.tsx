import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";
import { AttachSheet } from "./AttachSheet";
import { MessageOptionsSheet } from "./MessageOptionsSheet";
import { ModelsSheet } from "./ModelsSheet";
import type { UsagePartsProps } from "./UsageParts";

/** What a message box opens, over whichever screen it's on. */
export type MessageSheet =
  | "attach"
  | "options"
  // Opened from the options.
  | "models";

export interface MessageSheetsProps
  extends Pick<UsagePartsProps, "usage" | "quotas"> {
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
  onTakePhoto: () => void;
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
  quotas,
  onTakePhoto,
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
        onTakePhoto={onTakePhoto}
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
            quotas={quotas}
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
