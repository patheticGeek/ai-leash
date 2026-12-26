import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { MessagesSquare } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { type DiffTool, diffToolRow } from "./diffTool";
import { type FilesTool, filesToolRow } from "./filesTool";
import { type GitTool, gitToolRow } from "./gitTool";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { THREAD_STATUS, type ThreadRow } from "./threadRows";

export interface BoardToolsSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  // The project's own thread, once it's in use.
  projectThread: ThreadRow | null;
  onOpenProjectThread: () => void;
  // Why there's none to open from here.
  cannotOpen?: string;
  // The computer is making it.
  isWorking: boolean;
  // Of the project's main checkout, all three.
  git: GitTool;
  diff: DiffTool;
  files: FilesTool;
}

// What goes with a board, from the bottom of its screen: the project's own
// thread, and its main checkout's branch, diff and files. Its Actions and terminals go in
// here too.
export function BoardToolsSheet({
  isOpen,
  onOpenChange,
  projectThread,
  onOpenProjectThread,
  cannotOpen,
  isWorking,
  git,
  diff,
  files,
}: BoardToolsSheetProps) {
  const status = projectThread?.status;
  const tools: Record<string, { onOpen: () => void }> = { git, diff, files };
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Tools"
      height="hug"
    >
      <VStack gap={4}>
        <PanelRows
          label="Tools"
          isInset={false}
          rows={[
            {
              id: "project-thread",
              label: "Project thread",
              description: status
                ? THREAD_STATUS[status].label
                : "Plan work and start tasks by talking to an agent",
              startContent: status ? (
                <ThreadStatusIcon status={status} />
              ) : (
                <Icon icon={MessagesSquare} color="secondary" />
              ),
              isDisabled: isWorking || cannotOpen !== undefined,
            },
            gitToolRow(git),
            diffToolRow(diff),
            filesToolRow(files),
          ]}
          onActivate={(id) => {
            if (id === "project-thread") onOpenProjectThread();
            else tools[id]?.onOpen();
          }}
        />
        {cannotOpen && (
          <Text type="supporting" color="secondary">
            {cannotOpen}
          </Text>
        )}
      </VStack>
    </BottomSheet>
  );
}
