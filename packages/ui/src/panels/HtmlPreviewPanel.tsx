import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Check, Copy, Download, RotateCw } from "lucide-react";
import { HtmlPreviewFrame } from "../primitives/HtmlPreview";
import { useCopyToClipboard } from "../primitives/useCopyToClipboard";

const styles = stylex.create({
  host: { height: "100%", minHeight: 0 },
  frame: { flexGrow: 1, minHeight: 0 },
  message: { padding: spacingVars["--spacing-4"] },
});

export interface HtmlPreviewPanelProps {
  title: string;
  // The file it's from; undefined for a block in the thread.
  path?: string;
  // Null while it loads, or when it couldn't be read.
  html: string | null;
  error?: string;
  // Reads the file again; omitted when there's none.
  onReload?: () => void;
  onSave: (html: string) => void;
}

// A full-size HTML preview in a tab of its own: a thread's ```html block or
// an `.html` file the agent wrote. Same sandbox as the inline preview (see
// `HtmlPreview.tsx`).
export function HtmlPreviewPanel({
  title,
  path,
  html,
  error,
  onReload,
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
            {path ?? "HTML from the thread"}
          </Text>
        }
        endContent={
          <>
            {onReload && (
              <IconButton
                variant="ghost"
                size="sm"
                label="Reload"
                tooltip="Reload"
                icon={<RotateCw size={13} />}
                onClick={onReload}
              />
            )}
            <IconButton
              variant="ghost"
              size="sm"
              label="Copy HTML"
              tooltip="Copy HTML"
              isDisabled={html === null}
              icon={copied ? <Check size={13} /> : <Copy size={13} />}
              onClick={() => html !== null && copy(html)}
            />
            <IconButton
              variant="ghost"
              size="sm"
              label="Save as file"
              tooltip="Save as file"
              isDisabled={html === null}
              icon={<Download size={13} />}
              onClick={() => html !== null && onSave(html)}
            />
          </>
        }
      />
      {html !== null ? (
        <VStack xstyle={styles.frame}>
          <HtmlPreviewFrame html={html} isFill title={title} />
        </VStack>
      ) : (
        error && (
          <VStack xstyle={styles.message}>
            <Text type="supporting" color="secondary">
              Couldn't read {path}: {error}
            </Text>
          </VStack>
        )
      )}
    </VStack>
  );
}
