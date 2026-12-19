import { Button } from "@astryxdesign/core/Button";
import { Icon, type IconColor } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { VStack } from "@astryxdesign/core/VStack";
import {
  Circle,
  CircleCheck,
  CircleDot,
  CircleSlash,
  ClipboardList,
  Eye,
  type LucideIcon,
} from "lucide-react";
import { isToolError } from "../../../../lib/chatEntries";
import type {
  Plan,
  PlanItemStatus,
} from "../../../../lib/generated/chatEvents";
import { useAppStore } from "../../../../store";
import { CodeBlock } from "../../../../ui/CodeBlock";
import Markdown from "../../../../ui/Markdown";
import type { PanelEntry } from "../../chatStreams";
import { useChatStreamField } from "../../hooks/useChatStream";

// The parts of a `toolCalls.ts` row that are components, kept apart so that
// module exports no components and this one only components (Fast Refresh).

// Opens a tool call's `.html` file in a preview tab, read from the active
// conversation's checkout. It sits inside the row, which is itself a
// button toggling the call's detail, so its click and keys stop there.
export function PreviewFileButton({ path }: { path: string }) {
  const openPreviewTab = useAppStore((s) => s.openPreviewTab);
  const sessionId = useAppStore((s) => s.activeSessionId);
  return (
    <Button
      variant="ghost"
      size="sm"
      label="Preview"
      icon={<Icon icon={Eye} size="sm" />}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        openPreviewTab({ path, sessionId });
      }}
    />
  );
}

// Opens the chat's Plan tab, on the row of the proposal it shows: the
// chat's current one (an earlier turn's plan just expands in place). Like
// Preview, it sits inside the row's own toggle, so its click and keys stop
// there.
export function OpenPlanButton({ text }: { text: string }) {
  const sessionId = useAppStore((s) => s.activeSessionId);
  const openPlanTab = useAppStore((s) => s.openPlanTab);
  const current = useChatStreamField(sessionId, "plans")?.proposal;
  if (!sessionId || current?.text !== text) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      label="Open"
      tooltip="Open the plan in the side panel"
      icon={<Icon icon={ClipboardList} size="sm" />}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        openPlanTab(sessionId);
      }}
    />
  );
}

// A tool call's expanded detail: its input and its output (titled "Error"
// when the result is one), or, while it runs, what it has output so far.
export function ToolDetail({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const failed = isToolError(entry.result);
  const output = entry.result ?? entry.liveOutput;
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
};

// A plan row's expanded detail: its checklist, one item per line with its
// status as the icon, or the proposal's text.
export function PlanDetail({ plan }: { plan: Plan }) {
  if (plan.kind === "text") return <Markdown content={plan.text} />;
  return (
    <List density="compact" edge="flush">
      {plan.entries.map((item, i) => (
        <ListItem
          // biome-ignore lint/suspicious/noArrayIndexKey: items have no id, and a list is replaced whole
          key={i}
          label={item.content}
          startContent={
            <Icon
              icon={ITEM_ICON[item.status].icon}
              color={ITEM_ICON[item.status].color}
              size="sm"
            />
          }
        />
      ))}
    </List>
  );
}
