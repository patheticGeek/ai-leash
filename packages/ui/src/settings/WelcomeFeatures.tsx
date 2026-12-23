import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { AtSign, Bot, Brain, SquareKanban } from "lucide-react";

const FEATURES: { icon: IconType; title: string; text: string }[] = [
  {
    icon: Bot,
    title: "Mix agents on one project",
    text: "Pick Claude Code, Copilot, a local model or any ACP agent for each thread. An agent can also start sub-agents on another one.",
  },
  {
    icon: SquareKanban,
    title: "A board that agents can run",
    text: "Plan by chatting with the project thread. Each started task gets its own thread and git worktree.",
  },
  {
    icon: AtSign,
    title: "Bring any thread into the conversation",
    text: "Drag a thread into the message box, or type @ to find it. The agent can read what happened there, even if a different agent did the work. Threads can message each other too.",
  },
  {
    icon: Brain,
    title: "Context that outlives the agent",
    text: "Memory, skills and saved commands (Actions) belong to the project, whichever agent you use.",
  },
];

/** What sets AI Leash apart: the setup's last step (`OnboardingDialog`), and
 * all of `WelcomeDialog`. The list sits centred between the dialog's header,
 * whose padding is the space above it, and the last line. */
export function WelcomeFeatures() {
  return (
    <VStack height="100%" maxWidth={560}>
      <StackItem size="fill">
        <VStack gap={6} height="100%" vAlign="center" paddingBlockEnd={6}>
          {FEATURES.map((f) => (
            <HStack key={f.title} gap={3} vAlign="start">
              <Icon icon={f.icon} color="secondary" />
              <StackItem size="fill">
                <VStack gap={0.5}>
                  <Text type="label">{f.title}</Text>
                  <Text type="supporting" color="secondary">
                    {f.text}
                  </Text>
                </VStack>
              </StackItem>
            </HStack>
          ))}
        </VStack>
      </StackItem>
      <Text type="supporting" color="secondary">
        AI Leash is open source, has no telemetry and can run on local models.
      </Text>
    </VStack>
  );
}
