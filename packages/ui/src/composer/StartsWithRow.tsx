import type { StartingContext } from "@ai-leash/core/types";
import { InfoTip } from "@astryxdesign/core/InfoTip";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// A native agent gets all of it in its system prompt
// (`context::build_system_prompt`). An ACP agent only gets what the MCP
// bridge's instructions carry — the Actions and skills lists
// (`mcp_bridge::client::bridge_instructions`); AGENTS.md isn't sent, and
// memory is only there if it calls `read_memory`.
function tokens(ctx: StartingContext, isAcp: boolean): string[] {
  const out = isAcp ? [] : [...ctx.agentsMd];
  if (!isAcp && ctx.hasGlobalMemory) out.push("Global memory");
  if (!isAcp && ctx.hasProjectMemory) out.push("Project memory");
  if (ctx.skillCount > 0) out.push(plural(ctx.skillCount, "skill"));
  if (ctx.actionCount > 0) out.push(plural(ctx.actionCount, "action"));
  return out;
}

// The new-thread screen's "The agent starts with" row, under the composer
// (it takes the place of the `ai-thread-landing` template's category chips):
// what AI Leash folds into the system prompt for a thread there. For an ACP
// agent (`acpAgentLabel` set) it lists only what reaches it through the
// bridge, with an InfoTip saying the rest is up to the agent. Nothing for a
// native agent when there's nothing.
export default function StartsWithRow({
  context,
  acpAgentLabel,
  isFlush = false,
}: {
  context: StartingContext;
  // The selected agent's name when it's an ACP agent, else null.
  acpAgentLabel: string | null;
  // At its place's own edge, where nothing over it is inset (the phone).
  isFlush?: boolean;
}) {
  const isAcp = acpAgentLabel !== null;
  const items = tokens(context, isAcp);
  if (items.length === 0 && !isAcp) return null;
  return (
    <VStack gap={2} paddingInline={isFlush ? 0 : 3}>
      <HStack gap={1} vAlign="center">
        <Text type="supporting" weight="semibold" color="secondary">
          The agent starts with
        </Text>
        {isAcp && (
          <InfoTip
            label="What external agents get"
            content={`${acpAgentLabel} reads its own instruction files. From AI Leash it gets the Actions and skills lists; it reads AI Leash memory only when it asks for it.`}
          />
        )}
      </HStack>
      {items.length > 0 ? (
        <HStack gap={1} wrap="wrap">
          {items.map((t) => (
            <Token key={t} label={t} />
          ))}
        </HStack>
      ) : (
        <Text type="supporting" color="secondary">
          No Actions or skills in this project yet
        </Text>
      )}
    </VStack>
  );
}
