import type { PlanProposal } from "@ai-leash/core/transcript";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon, type IconColor } from "@astryxdesign/core/Icon";
import {
  Layout,
  LayoutContent,
  LayoutFooter,
  LayoutHeader,
} from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import {
  CircleCheck,
  CircleX,
  ClipboardList,
  Hourglass,
  type LucideIcon,
} from "lucide-react";
import { Markdown } from "../primitives";
import { usePresence } from "../primitives/usePresence";
import PlanApproval from "./PlanApproval";
import { promptScopeProps } from "./promptFocus";

const styles = stylex.create({
  // The body turns text selection off app-wide (`index.css`); a plan is
  // meant to be read, quoted and copied.
  selectable: { userSelect: "text", WebkitUserSelect: "text" },
  warning: { color: colorVars["--color-text-warning"] },
  success: { color: colorVars["--color-text-success"] },
  error: { color: colorVars["--color-text-error"] },
  secondary: { color: colorVars["--color-text-secondary"] },
});

const PLAIN = {
  icon: ClipboardList,
  color: "secondary",
  label: "Plan",
  tone: "secondary",
} as const;

// Where the proposal stands, in the status colours: amber while it waits on
// you, green once approved, red once rejected; a plan that asks nothing is
// just "Plan".
const STATUS: Record<
  Exclude<PlanProposal["approval"], undefined> | "none",
  {
    icon: LucideIcon;
    color: IconColor;
    label: string;
    tone: keyof typeof styles;
  }
> = {
  pending: {
    icon: Hourglass,
    color: "warning",
    label: "Waiting for your approval",
    tone: "warning",
  },
  approved: {
    icon: CircleCheck,
    color: "success",
    label: "Approved",
    tone: "success",
  },
  rejected: {
    icon: CircleX,
    color: "error",
    label: "Rejected",
    tone: "error",
  },
  none: PLAIN,
  unknown: PLAIN,
};

// The side panel's Plan tab: the thread's plan-mode
// proposal as Markdown under a one-line status bar, and, while the agent
// waits on it, the approval card at the bottom (`PlanApproval`), which
// slides in and out (`usePresence`). With no plan yet, an empty state that
// says how one gets here.
export default function PlanView({
  proposal,
  requestId,
  onAnswer,
  onAnswered,
}: {
  proposal: PlanProposal | null;
  // The pending approval request this tab answers, if any.
  requestId: string | null;
  onAnswer: (approved: boolean, feedback?: string) => void;
  // After an answer: where the app puts the focus back.
  onAnswered?: () => void;
}) {
  const plan = usePresence(proposal, "none");
  const approval = usePresence(requestId, "below");
  if (!plan.value) {
    return (
      <VStack padding={6}>
        <EmptyState
          isCompact
          icon={<Icon icon={ClipboardList} size="lg" color="secondary" />}
          title="No plan yet"
          description="When the agent finishes planning in Plan mode, its plan opens here for you to approve or send back with feedback."
        />
      </VStack>
    );
  }
  const status = STATUS[plan.value.approval ?? "none"];
  return (
    <Layout
      {...promptScopeProps}
      height="fill"
      header={
        <LayoutHeader padding={0}>
          <Toolbar
            label="Plan"
            size="sm"
            dividers={["bottom"]}
            startContent={
              <HStack gap={1.5} align="center">
                <Icon icon={status.icon} size="xsm" color={status.color} />
                <Text size="sm" maxLines={1} xstyle={styles[status.tone]}>
                  {status.label}
                </Text>
              </HStack>
            }
          />
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={4} isScrollable>
          <VStack
            xstyle={[styles.selectable, plan.xstyle]}
            onAnimationEnd={plan.onAnimationEnd}
          >
            <Markdown content={plan.value.text} />
          </VStack>
        </LayoutContent>
      }
      footer={
        approval.value ? (
          <LayoutFooter padding={3}>
            <VStack
              xstyle={approval.xstyle}
              onAnimationEnd={approval.onAnimationEnd}
            >
              <PlanApproval
                requestId={approval.value}
                onAnswer={onAnswer}
                onAnswered={onAnswered}
              />
            </VStack>
          </LayoutFooter>
        ) : undefined
      }
    />
  );
}
