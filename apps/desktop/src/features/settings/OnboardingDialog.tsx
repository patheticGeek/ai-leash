import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import {
  Layout,
  LayoutContent,
  LayoutFooter,
  LayoutHeader,
} from "@astryxdesign/core/Layout";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Step, Stepper } from "@astryxdesign/core/Stepper";
import { Text } from "@astryxdesign/core/Text";
import {
  Bot,
  MessageSquarePlus,
  Network,
  SquareKanban,
  Workflow,
} from "lucide-react";
import { useState } from "react";
import { isUsable, useBackends } from "@/data/backends";
import { usePreference, useSetPreferences } from "@/data/preferences";
import { useAcpDiscovering } from "@/lib/acpCatalogQuery";
import { useAppStore } from "@/store";
import SplitColumns from "./SplitColumns";
import AgentsSettingsTab from "./tabs/AgentsSettingsTab";
import { ThreadDefaultsCards } from "./tabs/DefaultAgentCard";
import { ThreadBehaviourCards } from "./tabs/ThreadSettingsTab";

const STEPS = [
  { label: "Agents", subtitle: "Choose the agents you want to work with." },
  {
    label: "Thread",
    subtitle: "Set how threads behave. You can change these in Settings later.",
  },
  { label: "Welcome", subtitle: "A few things worth knowing." },
];

const FEATURES: { icon: IconType; title: string; text: string }[] = [
  {
    icon: Bot,
    title: "Every agent in one place",
    text: "Claude Code, Copilot, Gemini, Ollama or any OpenAI-compatible API: pick one per thread and switch mid-project.",
  },
  {
    icon: SquareKanban,
    title: "A board where each task is its own thread",
    text: "Plan on a board; every task gets its own agent thread in its own git worktree, so work never collides.",
  },
  {
    icon: Network,
    title: "Sub-agents you can watch",
    text: "Delegate chunks of work to concurrent agents and follow each one as a nested thread or its own tab.",
  },
  {
    icon: Workflow,
    title: "Orchestrate from the project thread",
    text: "The project thread plans work, starts tasks and talks to task threads in both directions, so you can steer many agents from one place.",
  },
  {
    icon: MessageSquarePlus,
    title: "Side threads for quick questions",
    text: "Ask something about what an agent is doing without derailing it: a throwaway thread beside the main one.",
  },
];

// First launch: only the built-in agents are listed, so this walks through
// setting up agents (detected CLIs as one-click presets, or a custom agent
// or provider), the per-thread preferences, and a short welcome. It can't be
// dismissed; the last step's button finishes it. Shown only when
// `onboardingDone` is unset and no agent can run at launch (a built-in one
// whose CLI is installed counts).
export default function OnboardingDialog() {
  const done = usePreference("onboardingDone");
  const setPreferences = useSetPreferences();
  const loadingModels = useAcpDiscovering();
  const hasAgent = useBackends().some(isUsable);
  // Decided once at launch, so adding the first agent doesn't close the
  // dialog part-way through.
  const [needed] = useState(!done && !hasAgent);
  const [step, setStep] = useState(0);
  // An agent form with input Save hasn't stored: moving on would lose it. The
  // first step also needs an agent (or provider) added to move on.
  const [formOpen, setFormOpen] = useState(false);
  const last = step === STEPS.length - 1;
  const startNewProjectlessThread = useAppStore(
    (s) => s.startNewProjectlessThread,
  );
  // Lands on a new thread with no project picked, with the agent just added.
  const finish = () => {
    setPreferences({ onboardingDone: true });
    void startNewProjectlessThread();
  };

  return (
    <Dialog
      isOpen={needed && !done}
      purpose="required"
      width={1120}
      maxHeight="min(760px, calc(100dvh - 2rem))"
      padding={0}
      onOpenChange={() => {}}
    >
      <VStack height="min(760px, calc(100dvh - 2rem))">
        <Layout
          padding={6}
          header={
            <VStack>
              <DialogHeader
                title="Welcome to AI Leash"
                subtitle={STEPS[step].subtitle}
                hasDivider={false}
              />
              <LayoutHeader hasDivider={false} paddingBlockEnd={6}>
                <Stepper activeStep={step} label="Setup progress">
                  {STEPS.map((s, i) => (
                    <Step key={s.label} step={i} label={s.label} />
                  ))}
                </Stepper>
              </LayoutHeader>
            </VStack>
          }
          content={
            <LayoutContent isScrollable={step === 2}>
              {step === 0 && (
                <VStack gap={4} height="100%">
                  <Text type="supporting" color="secondary">
                    AI Leash drives the agent CLIs you already have through
                    their ACP (Agent Client Protocol) mode, so they keep their
                    own login and settings. You can also add a custom ACP
                    command, or a provider such as Ollama or any
                    OpenAI-compatible API.
                  </Text>
                  <StackItem size="fill">
                    <AgentsSettingsTab onDirtyChange={setFormOpen} split />
                  </StackItem>
                </VStack>
              )}
              {step === 1 && (
                <SplitColumns
                  start={
                    <VStack gap={5}>
                      <ThreadDefaultsCards />
                    </VStack>
                  }
                  end={
                    <VStack gap={5}>
                      <ThreadBehaviourCards />
                    </VStack>
                  }
                />
              )}
              {step === 2 && (
                <VStack height="100%" hAlign="center" vAlign="center">
                  <VStack gap={6} maxWidth={560}>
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
                </VStack>
              )}
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack gap={2} hAlign="end">
                {step > 0 && (
                  <Button
                    variant="ghost"
                    label="Back"
                    onClick={() => setStep(step - 1)}
                  />
                )}
                <Button
                  variant="primary"
                  label={last ? "Get started" : "Next"}
                  isDisabled={
                    (step === 0 && (formOpen || !hasAgent)) ||
                    (step === 1 && loadingModels)
                  }
                  onClick={() => (last ? finish() : setStep(step + 1))}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </VStack>
    </Dialog>
  );
}
