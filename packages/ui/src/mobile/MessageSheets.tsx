import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { ChartPie, FoldVertical } from "lucide-react";
import { AttachSheet } from "./AttachSheet";
import { contextFigure, hasUsage, type Usage } from "./contextUsage";
import { HelpSheet } from "./HelpSheet";
import { commandsOf } from "./messageOptions";
import type { MessageSheet } from "./messageSheets";
import { NoticeSheet } from "./NoticeSheet";
import { PROBLEM_TITLE, type Problem } from "./notices";
import { OptionRows, OptionsSheet } from "./OptionsSheet";
import { PhoneDivider, PhoneRows } from "./PhoneRows";
import { type OnSheetChange, SheetForm } from "./PhoneSheet";
import { ContextBar, UsageParts } from "./UsageParts";

export interface MessageSheetsProps extends Pick<Usage, "usage" | "quotas"> {
  sheet: string | null;
  onSheetChange: OnSheetChange<MessageSheet>;
  // What the row by the box told of (`noticeParts`).
  problem: Problem | null;
  // Null until the computer has said.
  options: ComposeOptions | null;
  onPick: (pick: ComposePick) => void;
  // As `OptionsSheet` has them.
  models: readonly AgentModels[] | null;
  modelsError: string | null;
  onReloadModels: () => void;
  // Left out when that can't be done now.
  onCompact?: () => void;
  onTakePhoto: () => void;
  onPickPhotos: () => void;
  onPickFiles: () => void;
  onMention: () => void;
  // Puts a command in the box.
  onCommand: (text: string) => void;
}

// The message box's own sheets: what can go with a message, and who answers.
export function MessageSheets({
  sheet,
  onSheetChange,
  problem,
  options,
  onPick,
  models,
  modelsError,
  onReloadModels,
  usage,
  quotas,
  onCompact,
  onTakePhoto,
  onPickPhotos,
  onPickFiles,
  onMention,
  onCommand,
}: MessageSheetsProps) {
  const close = () => onSheetChange(null, true);
  const used = { usage, quotas, agentId: options?.agent.id };
  return (
    <>
      <AttachSheet
        isOpen={sheet === "attach"}
        onClose={close}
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
      <HelpSheet
        isOpen={sheet === "help"}
        onClose={close}
        commands={commandsOf(options)}
        onPick={(text) => {
          close();
          onCommand(text);
        }}
      />
      {problem && (
        <NoticeSheet
          isOpen={sheet === "error"}
          onClose={close}
          title={PROBLEM_TITLE}
          text={problem.text}
          action={problem.action}
          onDismiss={problem.onDismiss}
        />
      )}
      {options?.blocked && (
        <NoticeSheet
          isOpen={sheet === "blocked"}
          onClose={close}
          title="Nothing can be sent yet"
          text={options.blocked}
        />
      )}
      {options && (
        <OptionsSheet
          sheet={sheet}
          onSheetChange={onSheetChange}
          options={options}
          onPick={onPick}
          models={models}
          modelsError={modelsError}
          onReloadModels={onReloadModels}
          first={{
            name: "options",
            title: "Message options",
            content: (
              <>
                <OptionRows options={options} onOpen={onSheetChange} />
                {hasUsage(used) && (
                  <>
                    <PhoneDivider />
                    <PhoneRows
                      label="Usage"
                      rows={[
                        {
                          id: "usage",
                          label: usage
                            ? `Context usage: ${contextFigure(usage)}`
                            : "Limits",
                          title: usage ? (
                            <UsageTitle usage={usage} />
                          ) : undefined,
                          icon: ChartPie,
                          hasChevron: true,
                        },
                      ]}
                      onActivate={() => onSheetChange("usage")}
                    />
                  </>
                )}
              </>
            ),
          }}
          pages={{
            usage: {
              title: usage ? "Context usage" : "Limits",
              content: (
                <>
                  <UsageParts usage={usage} quotas={[]} />
                  {usage && onCompact && (
                    <SheetForm>
                      <Button
                        variant="secondary"
                        size="lg"
                        width="100%"
                        label="Compact"
                        icon={<Icon icon={FoldVertical} />}
                        onClick={() => {
                          onCompact();
                          onSheetChange(null, true);
                        }}
                      />
                    </SheetForm>
                  )}
                  {usage && hasUsage({ ...used, usage: null }) && (
                    <PhoneDivider />
                  )}
                  <UsageParts {...used} usage={null} />
                </>
              ),
            },
          }}
        />
      )}
    </>
  );
}

function UsageTitle({ usage }: { usage: NonNullable<Usage["usage"]> }) {
  return (
    <VStack gap={2}>
      <HStack gap={2} align="center">
        <StackItem size="fill">
          <Text maxLines={1}>Context usage</Text>
        </StackItem>
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {contextFigure(usage)}
        </Text>
      </HStack>
      <ContextBar usage={usage} />
    </VStack>
  );
}
