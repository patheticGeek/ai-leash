import type { DetectedAgentCli } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { useQuery } from "@tanstack/react-query";
import { Check, Cloud, Plus, Server, SquareTerminal } from "lucide-react";
import { saveBackend, useBackends } from "../../data/backends";
import { qk } from "../../data/keys";
import { api } from "../../lib/tauriApi";

// Agent CLIs found on PATH, each added in one click as its ACP preset (the
// same ids and commands as Rust's `presets::CLI_PRESETS`, so adding one that
// was deleted brings back exactly the preset; the built-in agents are always
// listed, so they're not offered here), plus a way into adding a native /
// OpenAI-compatible provider, with one button per kind so none needs a menu.
// Shown in Settings > Agents' Add ACP agent form, the first-run setup and,
// with no enabled agent, on the new-thread screen.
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

export default function AgentSetupCard({
  onAdd,
  withButtons = true,
  hideAdded = false,
  onAdded,
}: {
  onAdd: (kind: AddKind) => void;
  // The add-by-kind buttons inside the card; off where they sit elsewhere.
  withButtons?: boolean;
  // Leave out CLIs already added (Settings); the first-run setup keeps them,
  // marked Added.
  hideAdded?: boolean;
  // Called once a detected CLI is added (Settings' Add ACP agent form closes).
  onAdded?: () => void;
}) {
  const backends = useBackends();
  const { data: clis = [] } = useQuery({
    queryKey: qk.agentClis,
    queryFn: () => api.detectAgentClis(),
    staleTime: 60_000,
  });
  const found = clis.filter(
    (c) =>
      c.installed &&
      !(hideAdded && backends.some((b) => b.id === c.id && b.enabled)),
  );
  if (hideAdded && found.length === 0) return null;

  function add(cli: DetectedAgentCli) {
    const existing = backends.find((b) => b.id === cli.id);
    void saveBackend(
      existing
        ? { ...existing, enabled: true }
        : {
            id: cli.id,
            label: cli.label,
            enabled: true,
            kind: "acp",
            launchCommand: cli.command,
          },
    ).then(() => onAdded?.());
  }

  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <VStack gap={0.5}>
          <Text type="label">Add an agent</Text>
          <Text type="supporting" color="secondary">
            {found.length > 0
              ? "These agent CLIs are installed on this computer."
              : "No other agent CLI was found on this computer. Install Claude Code or the GitHub Copilot CLI to use the built-in agents, or add one below."}
          </Text>
        </VStack>
        {found.map((cli) => {
          const added = backends.some((b) => b.id === cli.id && b.enabled);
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
                  onClick={() => add(cli)}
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
