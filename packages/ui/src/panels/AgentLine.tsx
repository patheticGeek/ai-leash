import type { BrowserAgentState } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { StatusDot, type StatusDotVariant } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import MetaText from "../primitives/MetaText";

const styles = stylex.create({
  line: {
    flexShrink: 0,
    paddingBlock: spacingVars["--spacing-1"],
    paddingInlineStart: spacingVars["--spacing-3"],
    paddingInlineEnd: spacingVars["--spacing-2"],
  },
  said: { minWidth: 0 },
});

export interface AgentLineProps
  extends Pick<BrowserAgentState, "control" | "isWaiting" | "lastAction"> {
  /** The agent's turn is running. */
  isRunning: boolean;
  onTakeOver: () => void;
  onHandBack: () => void;
}

interface Said {
  dot: StatusDotVariant;
  who: string;
  what: string;
}

function said({
  control,
  isWaiting,
  isRunning,
  lastAction,
}: AgentLineProps): Said {
  if (control === "user") {
    return isWaiting
      ? { dot: "warning", who: "The agent is waiting", what: "for the page" }
      : {
          dot: "neutral",
          who: "You're in control",
          what: "The agent can't see or use the page",
        };
  }
  const what = lastAction?.text ?? "";
  if (control === "taking") {
    return {
      dot: "accent",
      who: "Agent",
      what: "Finishing what it began, then it's yours",
    };
  }
  return isRunning
    ? { dot: "accent", who: "Agent", what }
    : { dot: "neutral", who: "Agent", what: what && `${what} · done` };
}

/** Who has an agent's page and what the agent did last, with the button that
 * gives the page to the other. */
export function AgentLine({
  isNudged,
  ...props
}: AgentLineProps & {
  /** The user tried to use the page: points at the button. */
  isNudged: boolean;
}) {
  const { control, onTakeOver, onHandBack } = props;
  const { dot, who, what } = said(props);
  const isTaken = control === "user";
  return (
    <>
      <HStack gap={2} vAlign="center" xstyle={styles.line}>
        <StatusDot
          variant={dot}
          isPulsing={dot === "accent"}
          label=""
          aria-hidden
        />
        {/* Only this is read out: the actions would be a stream of them. */}
        <MetaText role="status" weight="medium">
          {who}
        </MetaText>
        <StackItem size="fill" xstyle={styles.said}>
          <Text type="supporting" color="secondary" maxLines={1}>
            {isNudged ? "Take over to use the page" : what}
          </Text>
        </StackItem>
        <Button
          size="sm"
          variant={isTaken || isNudged ? "primary" : "secondary"}
          label={isTaken ? "Hand back" : "Take over"}
          isLoading={control === "taking"}
          onClick={isTaken ? onHandBack : onTakeOver}
        />
      </HStack>
      <Divider />
    </>
  );
}
