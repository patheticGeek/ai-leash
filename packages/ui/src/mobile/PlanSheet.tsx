import type { PlanProposal } from "@ai-leash/core/transcript";
import { Icon, type IconColor } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { CircleCheck, CircleX, Hourglass, type LucideIcon } from "lucide-react";
import { Markdown } from "../primitives";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

const styles = stylex.create({
  // The page has it off; a plan is there to be quoted and copied.
  selectable: { userSelect: "text", WebkitUserSelect: "text" },
  pending: { color: colorVars["--color-text-warning"] },
  approved: { color: colorVars["--color-text-success"] },
  rejected: { color: colorVars["--color-text-error"] },
});

// As the desktop's Plan tab has them (`PlanView`).
const STATUS: Record<
  "pending" | "approved" | "rejected",
  { icon: LucideIcon; color: IconColor; label: string }
> = {
  pending: {
    icon: Hourglass,
    color: "warning",
    label: "Waiting for your approval",
  },
  approved: { icon: CircleCheck, color: "success", label: "Approved" },
  rejected: { icon: CircleX, color: "error", label: "Rejected" },
};

// The desktop's Plan tab: the thread's plan, and where it stands. Approving it is
// the permission request's, by the message box.
export function PlanSheet({
  isOpen,
  onClose,
  proposal: { text, approval },
}: {
  isOpen: boolean;
  onClose: () => void;
  proposal: PlanProposal;
}) {
  // A newer computer's says nothing.
  const known = approval === "unknown" ? undefined : approval;
  const status = known && STATUS[known];
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Plan"
      height="tall"
      top={
        status && (
          <HStack gap={2} align="center">
            <Icon icon={status.icon} size="sm" color={status.color} />
            <Text type="supporting" xstyle={known && styles[known]}>
              {status.label}
            </Text>
          </HStack>
        )
      }
    >
      <SheetForm>
        <VStack xstyle={styles.selectable}>
          <Markdown content={text} />
        </VStack>
      </SheetForm>
    </PhoneSheet>
  );
}
