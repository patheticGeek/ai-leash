import {
  isToolError,
  type PanelEntry,
  patchFiles,
  type QuestionCall,
} from "@ai-leash/core/transcript";
import type { Plan, PlanItemStatus } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon, type IconColor } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import {
  Circle,
  CircleCheck,
  CircleDot,
  CircleSlash,
  ClipboardList,
  Eye,
  Globe,
  type LucideIcon,
} from "lucide-react";
import { type KeyboardEvent, useContext } from "react";
import { CodeBlock, Markdown } from "../primitives";
import { ThreadSurfaceContext } from "./threadSurface";
import { rowIcon } from "./turnInset";
import { transcriptControl } from "./useTranscriptKeys";

const styles = stylex.create({
  // Agent- and user-written plain text: its line breaks kept, wrapped in full.
  plain: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  waiting: { color: colorVars["--color-text-warning"], whiteSpace: "nowrap" },
});

// The parts of a `toolCalls.ts` row that are components, kept apart so that
// module exports no components and this one only components (Fast Refresh).

// Enter and Space press the button without also toggling the row around it;
// the arrows still reach the transcript.
function keepPress(e: KeyboardEvent) {
  if (e.key === "Enter" || e.key === " ") e.stopPropagation();
}

// Opens a tool call's `.html` file in a preview (`onPreviewFile`). It sits inside the row, which is itself a
// button toggling the call's detail, so its click and keys stop there.
export function PreviewFileButton({ path }: { path: string }) {
  const { onPreviewFile } = useContext(ThreadSurfaceContext);
  if (!onPreviewFile) return null;
  return (
    <Button
      {...transcriptControl}
      variant="ghost"
      size="sm"
      xstyle={rowIcon.inToolRow}
      label="Preview"
      icon={<Icon icon={Eye} size="sm" />}
      onKeyDown={keepPress}
      onClick={(e) => {
        e.stopPropagation();
        onPreviewFile(path);
      }}
    />
  );
}

// Opens the plan view, on the row of the proposal it shows: the thread's
// current one (an earlier turn's plan just expands in place). Like
// Preview, it sits inside the row's own toggle, so its click and keys stop
// there.
export function OpenPlanButton({ text }: { text: string }) {
  const { currentPlanText, onOpenPlan } = useContext(ThreadSurfaceContext);
  if (!onOpenPlan || currentPlanText !== text) return null;
  return (
    <Button
      {...transcriptControl}
      variant="ghost"
      size="sm"
      xstyle={rowIcon.inToolRow}
      label="Open"
      tooltip="Open the plan in the side panel"
      icon={<Icon icon={ClipboardList} size="sm" />}
      onKeyDown={keepPress}
      onClick={(e) => {
        e.stopPropagation();
        onOpenPlan();
      }}
    />
  );
}

// On a call of the agent's browser tools: that it waits for the user, and the
// way to its tab. Like Preview, it keeps its click and keys to itself.
export function BrowserCallExtras({ isRunning }: { isRunning: boolean }) {
  const { browser } = useContext(ThreadSurfaceContext);
  if (!browser) return null;
  return (
    <HStack gap={1} vAlign="center">
      {isRunning && browser.isTaken && (
        <Text type="supporting" xstyle={styles.waiting}>
          Waiting for you to hand back
        </Text>
      )}
      <IconButton
        {...transcriptControl}
        variant="ghost"
        size="sm"
        xstyle={rowIcon.inToolRow}
        label="Show the browser"
        tooltip="Show the browser"
        icon={<Icon icon={Globe} size="sm" />}
        onKeyDown={keepPress}
        onClick={(e) => {
          e.stopPropagation();
          browser.onShow();
        }}
      />
    </HStack>
  );
}

// What a call changed, a diff per file.
function PatchDetail({ patch }: { patch: string }) {
  return (
    <VStack gap={2} width="100%">
      {patchFiles(patch).map(({ path, isNew, hunks }) => (
        <CodeBlock
          key={path}
          code={hunks || "(empty file)"}
          path={path}
          title={isNew ? `${path} (new)` : path}
          isDiff={hunks !== ""}
          hasLanguageLabel={false}
          size="sm"
          width="100%"
          maxHeight={400}
        />
      ))}
    </VStack>
  );
}

// A tool call's expanded detail: what it changed, when that's known, else its
// input and its output (titled "Error" when the result is one), or, while it
// runs, what it has output so far.
export function ToolDetail({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const failed = isToolError(entry.result);
  const output = entry.result ?? entry.liveOutput;
  if (entry.diff && !failed) return <PatchDetail patch={entry.diff} />;
  return (
    <VStack gap={2} width="100%">
      <CodeBlock
        code={JSON.stringify(entry.args, null, 2) ?? "null"}
        language="json"
        title="Input"
        hasLanguageLabel={false}
        size="sm"
        width="100%"
        maxHeight={240}
        isWrapped
      />
      {output !== undefined && (
        <CodeBlock
          code={output || "(no output)"}
          title={failed ? "Error" : "Output"}
          hasLanguageLabel={false}
          size="sm"
          width="100%"
          maxHeight={240}
          isWrapped
        />
      )}
    </VStack>
  );
}

const ITEM_ICON: Record<
  PlanItemStatus,
  { icon: LucideIcon; color: IconColor }
> = {
  pending: { icon: Circle, color: "tertiary" },
  in_progress: { icon: CircleDot, color: "accent" },
  completed: { icon: CircleCheck, color: "success" },
  cancelled: { icon: CircleSlash, color: "tertiary" },
  unknown: { icon: Circle, color: "tertiary" },
};

// A checklist item's status, as its icon.
export function PlanItemIcon({ status }: { status: PlanItemStatus }) {
  const { icon, color } = ITEM_ICON[status];
  return <Icon icon={icon} color={color} size="sm" />;
}

// A plan row's expanded detail: its checklist, one item per line with its
// status as the icon, or the proposal's text.
export function PlanDetail({ plan }: { plan: Plan }) {
  if (plan.kind === "text") return <Markdown content={plan.text} />;
  if (plan.kind !== "items") return null;
  return (
    <List density="compact" edge="flush">
      {plan.items.map((item, i) => (
        <ListItem
          // biome-ignore lint/suspicious/noArrayIndexKey: items have no id, and a list is replaced whole
          key={i}
          label={item.text}
          startContent={<PlanItemIcon status={item.status} />}
        />
      ))}
    </List>
  );
}

const NO_ANSWER: Record<QuestionCall["outcome"], string> = {
  waiting: "Waiting for your answer",
  answered: "Skipped",
  declined: "You declined to answer",
  unanswered: "No answer",
};

// A question row's expanded detail: each question, small, with its answer
// under it.
export function QuestionDetail({ call }: { call: QuestionCall }) {
  return (
    <VStack gap={3} width="100%">
      {call.message && (
        <Text size="sm" color="secondary" xstyle={styles.plain}>
          {call.message}
        </Text>
      )}
      {call.questions.map(({ question, answer }) => (
        <VStack key={question} gap={0.5}>
          <Text size="sm" color="secondary" xstyle={styles.plain}>
            {question}
          </Text>
          <Text
            color={answer === null ? "secondary" : "primary"}
            xstyle={styles.plain}
          >
            {answer ?? NO_ANSWER[call.outcome]}
          </Text>
        </VStack>
      ))}
    </VStack>
  );
}
