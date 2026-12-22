import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Check, Cloud, Plus, Server, SquareTerminal } from "lucide-react";

// Agent CLIs found on PATH, each added in one click as its ACP preset (the
// same ids and commands as Rust's `presets::CLI_PRESETS`, so adding one that
// was deleted brings back exactly the preset; the built-in agents are always
// listed, so they're not offered here), plus a way into adding a native /
// OpenAI-compatible provider, with one button per kind so none needs a menu.
// Shown in Settings > Agents' Add ACP agent form, the first-run setup and,
// with no enabled agent, on the new-thread screen.
/** An agent CLI found on this computer. */
export interface SetupCli {
  id: string;
  label: string;
  /** Its launch command. */
  command: string;
  /** Already one of the agents, and turned on. */
  isAdded: boolean;
}

export type AddKind = "acp" | "ollama" | "openAiCompatible";

// One button per kind, so none needs a menu.
export function AddAgentButtons({ onAdd }: { onAdd: (kind: AddKind) => void }) {
  return (
    <HStack gap={2} wrap="wrap">
      <Button
        size="sm"
        variant="secondary"
        label="Add ACP agent"
        icon={<Icon icon={SquareTerminal} size="sm" />}
        onClick={() => onAdd("acp")}
      />
      <Button
        size="sm"
        variant="secondary"
        label="Add Ollama"
        icon={<Icon icon={Server} size="sm" />}
        onClick={() => onAdd("ollama")}
      />
      <Button
        size="sm"
        variant="secondary"
        label="Add OpenAI"
        icon={<Icon icon={Cloud} size="sm" />}
        onClick={() => onAdd("openAiCompatible")}
      />
    </HStack>
  );
}

export function AgentSetup({
  clis,
  onAddCli,
  onAdd,
  withButtons = true,
}: {
  clis: SetupCli[];
  onAddCli: (cli: SetupCli) => void;
  onAdd: (kind: AddKind) => void;
  // The add-by-kind buttons inside the card; off where they sit elsewhere.
  withButtons?: boolean;
}) {
  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <VStack gap={0.5}>
          <Text type="label">Add an agent</Text>
          <Text type="supporting" color="secondary">
            {clis.length > 0
              ? "These agent CLIs are installed on this computer."
              : "No other agent CLI was found on this computer. Install Claude Code or the GitHub Copilot CLI to use the built-in agents, or add one below."}
          </Text>
        </VStack>
        {clis.map((cli) => {
          const added = cli.isAdded;
          return (
            <HStack key={cli.id} gap={2} vAlign="center">
              <Icon icon={SquareTerminal} size="sm" color="secondary" />
              <StackItem size="fill">
                <VStack gap={0}>
                  <Text type="label">{cli.label}</Text>
                  <Text type="supporting" color="secondary">
                    {cli.command}
                  </Text>
                </VStack>
              </StackItem>
              {/* A long CLI path wraps; the button keeps its width. */}
              <StackItem>
                <Button
                  size="sm"
                  variant={added ? "ghost" : "secondary"}
                  label={added ? "Added" : "Add"}
                  icon={<Icon icon={added ? Check : Plus} size="sm" />}
                  isDisabled={added}
                  onClick={() => onAddCli(cli)}
                />
              </StackItem>
            </HStack>
          );
        })}
        {withButtons && <AddAgentButtons onAdd={onAdd} />}
      </VStack>
    </Card>
  );
}
