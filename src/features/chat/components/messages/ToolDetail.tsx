import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/VStack";
import { Eye } from "lucide-react";
import { isToolError } from "../../../../lib/chatEntries";
import { useAppStore } from "../../../../store";
import type { PanelEntry } from "../../hooks/useChatStream";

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

// A tool call's expanded detail: its input and its output (titled "Error" when the result is one).
export function ToolDetail({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const failed = isToolError(entry.result);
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
      {entry.result !== undefined && (
        <CodeBlock
          code={entry.result || "(no output)"}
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
