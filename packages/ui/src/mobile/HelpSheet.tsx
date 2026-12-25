import type { AcpCommandInfo } from "@ai-leash/core/types";
import { SquareTerminal } from "lucide-react";
import { commandIcon, isLocalCommand } from "../thread/commandIcon";
import { PhoneNote, PhoneRows, PhoneSection } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

// "/help": what a thread accepts, each a tap from being typed.
export function HelpSheet({
  isOpen,
  onClose,
  commands,
  onPick,
}: {
  isOpen: boolean;
  onClose: () => void;
  commands: readonly AcpCommandInfo[];
  // Puts it in the message box.
  onPick: (text: string) => void;
}) {
  const group = (title: string, isLocal: boolean) => {
    const list = commands.filter((c) => isLocalCommand(c) === isLocal);
    return (
      list.length > 0 && (
        <PhoneSection title={title}>
          <PhoneRows
            label={title}
            onActivate={(name) => onPick(`/${name} `)}
            rows={list.map((command) => ({
              id: command.name,
              label: `/${command.name}`,
              description: command.description || undefined,
              icon: commandIcon(command),
              value: command.hint ?? undefined,
            }))}
          />
        </PhoneSection>
      )
    );
  };
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Commands">
      <PhoneNote>Type / or ! at the start of a message.</PhoneNote>
      <PhoneSection title="Shell">
        <PhoneRows
          label="Shell"
          onActivate={() => onPick("!")}
          rows={[
            {
              id: "shell",
              label: "!command",
              description:
                'Run a shell command directly: no permission prompt, the result is shown as a tool call. Start with a space (" !…") to send a literal message instead.',
              descriptionLines: 5,
              icon: SquareTerminal,
            },
          ]}
        />
      </PhoneSection>
      {group("Built-in", true)}
      {group("Agent", false)}
    </PhoneSheet>
  );
}
