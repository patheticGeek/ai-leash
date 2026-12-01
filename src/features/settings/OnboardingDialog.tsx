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
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { BookText, ShieldCheck, SquareKanban, Zap } from "lucide-react";
import { useState } from "react";
import { useBackends } from "@/data/backends";
import { usePreference, useSetPreferences } from "@/data/preferences";
import { useAcpDiscovering } from "@/lib/acpCatalogQuery";
import SplitColumns from "./SplitColumns";
import AgentsSettingsTab from "./tabs/AgentsSettingsTab";
import { ChatBehaviourCards, ChatDefaultsCards } from "./tabs/ChatSettingsTab";

const styles = stylex.create({
  welcome: {
    paddingBlock: spacingVars["--spacing-8"],
  },
});

const STEPS = [
  { label: "Agents", subtitle: "Choose the agents you want to work with." },
  {
    label: "Chat",
    subtitle: "Set how chats behave. You can change these in Settings later.",
  },
  { label: "Welcome", subtitle: "A few things worth knowing." },
];

const FEATURES: { icon: IconType; title: string; text: string }[] = [
  {
    icon: ShieldCheck,
    title: "You stay in control",
    text: "Tool calls show inline, and destructive ones ask before they run.",
  },
  {
    icon: Zap,
    title: "Actions",
    text: "Name a project command once; it runs in a terminal you and the agent can both see.",
  },
  {
    icon: SquareKanban,
    title: "Project boards",
    text: "Plan work on a board; each task gets its own chat in its own git worktree.",
  },
  {
    icon: BookText,
    title: "AGENTS.md, memory and skills",
    text: "Give every agent your instructions and notes, picked up mid-session.",
  },
];

// First launch: nothing is seeded, so this walks through adding agents
// (detected CLIs as one-click presets, or a custom agent or provider), the
// per-chat preferences, and a short welcome. It can't be dismissed; the last
// step's button finishes it. Shown only when `onboardingDone` is unset and no
// agent is enabled at launch.
export default function OnboardingDialog() {
  const done = usePreference("onboardingDone");
  const setPreferences = useSetPreferences();
  const loadingModels = useAcpDiscovering();
  const hasAgent = useBackends().some((b) => b.enabled);
  // Decided once at launch, so adding the first agent doesn't close the
  // dialog part-way through.
  const [needed] = useState(!done && !hasAgent);
  const [step, setStep] = useState(0);
  // An agent form with input Save hasn't stored: moving on would lose it. The
  // first step also needs an agent (or provider) added to move on.
  const [formOpen, setFormOpen] = useState(false);
  const last = step === STEPS.length - 1;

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
                      <ChatDefaultsCards />
                    </VStack>
                  }
                  end={
                    <VStack gap={5}>
                      <ChatBehaviourCards />
                    </VStack>
                  }
                />
              )}
              {step === 2 && (
                <VStack gap={6} xstyle={styles.welcome}>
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
                  onClick={() =>
                    last
                      ? setPreferences({ onboardingDone: true })
                      : setStep(step + 1)
                  }
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </VStack>
    </Dialog>
  );
}
