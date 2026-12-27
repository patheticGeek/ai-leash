import type { AgentConfig, AgentProgram } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Check, Cloud, Plus, Server, SquareTerminal } from "lucide-react";

// Agent CLIs found on this computer, each added in one click (the built-in
// agents are always listed, so they're not offered here), plus a way into adding a native /
// OpenAI-compatible provider, with one button per kind so none needs a menu.
// Shown in Settings > Agents' Add ACP agent form, the first-run setup and,
// with no enabled agent, on the new-thread screen.
/** An agent CLI, or a model server (`host`), found on this computer. */
export interface SetupCli extends Omit<AgentProgram, "launchCommand"> {
  /** What it runs; for a server, none. */
  launchCommand?: string;
  /** A model server's address: it's added as an Ollama provider. */
  host?: string;
  /** Already one of the agents, and turned on. */
  isAdded: boolean;
}

export type AddKind = AgentConfig["kind"];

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
        onClick={() => onAdd("openai_compatible")}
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
              ? "Found on this computer."
              : "No other agent CLI was found on this computer. Install Claude Code or the GitHub Copilot CLI to use the built-in agents, or add one below."}
          </Text>
        </VStack>
        {clis.map((cli) => {
          const added = cli.isAdded;
          return (
            <HStack key={cli.id} gap={2} vAlign="center">
              <Icon
                icon={cli.host ? Server : SquareTerminal}
                size="sm"
                color="secondary"
              />
              <StackItem size="fill">
                <VStack gap={0}>
                  <Text type="label">{cli.name}</Text>
                  <Text type="supporting" color="secondary">
                    {cli.host ?? cli.launchCommand}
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
