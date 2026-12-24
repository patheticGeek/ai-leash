import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import * as stylex from "@stylexjs/stylex";
import { Check, Copy, Download } from "lucide-react";
import { HtmlPreviewFrame } from "../primitives/HtmlPreview";
import { useCopyToClipboard } from "../primitives/useCopyToClipboard";

const styles = stylex.create({
  host: { height: "100%", minHeight: 0 },
  frame: { flexGrow: 1, minHeight: 0 },
});

export interface HtmlPreviewPanelProps {
  title: string;
  html: string;
  onSave: (html: string) => void;
}

// A thread's ```html block, full size in a tab of its own. Same sandbox as the
// inline preview (see `HtmlPreview.tsx`). A file's is `HtmlFilePanel`.
export function HtmlPreviewPanel({
  title,
  html,
  onSave,
}: HtmlPreviewPanelProps) {
  const { copy, copied } = useCopyToClipboard();
  return (
    <VStack xstyle={styles.host}>
      <Toolbar
        label="Preview"
        size="sm"
        dividers={["bottom"]}
        startContent={
          <Text type="supporting" color="secondary" maxLines={1}>
            HTML from the thread
          </Text>
        }
        endContent={
          <>
            <IconButton
              variant="ghost"
              size="sm"
              label="Copy HTML"
              tooltip="Copy HTML"
              icon={copied ? <Check size={13} /> : <Copy size={13} />}
              onClick={() => copy(html)}
            />
            <IconButton
              variant="ghost"
              size="sm"
              label="Save as file"
              tooltip="Save as file"
              icon={<Download size={13} />}
              onClick={() => onSave(html)}
            />
          </>
        }
      />
      <VStack xstyle={styles.frame}>
        <HtmlPreviewFrame html={html} isFill title={title} />
      </VStack>
    </VStack>
  );
}
