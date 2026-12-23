import { Button } from "@astryxdesign/core/Button";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { CirclePlay, PanelsTopLeft, SquareKanban } from "lucide-react";

/** Something the welcome offers to set up: the app fills in the message box
 * for it, and sends nothing. */
export type WelcomeTry = "mockup" | "plan" | "actions";

const FEATURES: {
  id: WelcomeTry;
  icon: IconType;
  title: string;
  text: string;
  action: string;
}[] = [
  {
    id: "mockup",
    icon: PanelsTopLeft,
    title: "See an idea before you build it",
    text: "Ask for a mockup and try it right in the reply. No project needed.",
    action: "Mock something up",
  },
  {
    id: "plan",
    icon: SquareKanban,
    title: "Turn an idea into a plan",
    text: "Describe a feature and the agent breaks it into tasks on your board. Each one you start gets its own thread.",
    action: "Plan a feature",
  },
  {
    id: "actions",
    icon: CirclePlay,
    title: "Run your project in one click",
    text: "Let the agent find your dev, test and build commands and save them as Actions.",
    action: "Find my commands",
  },
];

/** Things to try right away: the setup's last step (`OnboardingDialog`), and
 * all of `WelcomeDialog`. The list sits centred between the
 * dialog's header, whose padding is the space above it, and the last line. */
export function WelcomeFeatures({
  onTry,
}: {
  onTry: (feature: WelcomeTry) => void;
}) {
  return (
    <VStack width="100%" maxWidth={600} height="100%">
      <StackItem size="fill">
        <VStack gap={6} height="100%" vAlign="center" paddingBlockEnd={6}>
          {FEATURES.map((f) => (
            <HStack key={f.id} gap={3} vAlign="center">
              <Icon icon={f.icon} color="secondary" />
              <StackItem size="fill">
                <VStack gap={0.5}>
                  <Text type="label">{f.title}</Text>
                  <Text type="supporting" color="secondary">
                    {f.text}
                  </Text>
                </VStack>
              </StackItem>
              <StackItem>
                <Button
                  variant="secondary"
                  label={f.action}
                  onClick={() => onTry(f.id)}
                />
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
