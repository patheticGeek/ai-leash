import { MessagesSquare } from "lucide-react";
import { type ActionsTool, actionsToolRow } from "./actionsTool";
import { type DiffTool, diffToolRow } from "./diffTool";
import { type FilesTool, filesToolRow } from "./filesTool";
import { type GitTool, gitToolRow } from "./gitTool";
import { PhoneDivider, PhoneNote, PhoneRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { type TerminalsTool, terminalsToolRow } from "./terminalsTool";
import { THREAD_STATUS, type ThreadRow } from "./threadRows";

export interface BoardToolsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  // The project's own thread, once it's in use.
  projectThread: ThreadRow | null;
  onOpenProjectThread: () => void;
  // Why there's none to open from here.
  cannotOpen?: string;
  // The computer is making it.
  isWorking: boolean;
  // Of the project's main checkout, all of them.
  git: GitTool;
  diff: DiffTool;
  files: FilesTool;
  actionsTool: ActionsTool;
  terminalsTool: TerminalsTool;
}

// What goes with a board: the project's own thread, and its main checkout's
// diff, files, Actions, terminals and branches.
export function BoardToolsSheet({
  isOpen,
  onClose,
  projectThread,
  onOpenProjectThread,
  cannotOpen,
  isWorking,
  git,
  diff,
  files,
  actionsTool,
  terminalsTool,
}: BoardToolsSheetProps) {
  const status = projectThread?.status;
  const tools: Record<string, { onOpen: () => void }> = {
    git,
    diff,
    files,
    actions: actionsTool,
    terminals: terminalsTool,
  };
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Tools">
      <PhoneRows
        label="Project thread"
        rows={[
          {
            id: "project-thread",
            label: "Project thread",
            description: status
              ? THREAD_STATUS[status].label
              : "Plan work and start tasks by talking to an agent",
            icon: MessagesSquare,
            startContent: status && <ThreadStatusIcon status={status} />,
            hasChevron: cannotOpen === undefined,
            isDisabled: isWorking || cannotOpen !== undefined,
          },
        ]}
        onActivate={onOpenProjectThread}
      />
      {cannotOpen && <PhoneNote>{cannotOpen}</PhoneNote>}
      <PhoneDivider />
      <PhoneRows
        label="Tools"
        rows={[
          diffToolRow(diff),
          filesToolRow(files),
          actionsToolRow(actionsTool),
          terminalsToolRow(terminalsTool),
          gitToolRow(git),
        ]}
        onActivate={(id) => tools[id]?.onOpen()}
      />
    </PhoneSheet>
  );
}
