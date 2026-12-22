// The crash log: one row with Refresh / Copy / Clear, the log itself in a
// wrapped CodeBlock under it (or a compact empty state).

import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Check, CircleAlert, Copy, RefreshCw, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { CodeBlock } from "../primitives/CodeBlock";
import { useCopyToClipboard } from "../primitives/useCopyToClipboard";
import { SettingsCard, SettingsRow } from "./SettingsCard";

export function CrashLogSettings({
  log,
  onRefresh,
  onClear,
}: {
  /** The whole log; null while it loads. */
  log: string | null;
  onRefresh: () => void;
  onClear: () => void;
}) {
  const { copy, copied } = useCopyToClipboard();

  let detail: ReactNode;
  if (log === null) {
    detail = (
      <Text type="supporting" color="secondary">
        Loading…
      </Text>
    );
  } else if (log === "") {
    detail = (
      <EmptyState
        isCompact
        icon={<Icon icon={Check} color="secondary" />}
        title="No crashes logged"
        description="Anything that goes wrong shows up here, including crashes from earlier runs."
      />
    );
  } else {
    detail = (
      <CodeBlock
        code={log}
        language="plaintext"
        width="100%"
        size="sm"
        maxHeight={480}
        hasCopyButton={false}
        hasLanguageLabel={false}
        isWrapped
      />
    );
  }

  return (
    <VStack gap={5}>
      <SettingsCard title="Crash log">
        <SettingsRow
          title="Recorded crashes"
          icon={CircleAlert}
          description="Backend panics and frontend errors (uncaught exceptions, unhandled promise rejections, React crashes), appended as they happen and kept across restarts."
          control={
            <HStack gap={1}>
              <IconButton
                variant="ghost"
                size="sm"
                label="Refresh"
                tooltip="Refresh"
                icon={<Icon icon={RefreshCw} size="sm" />}
                onClick={onRefresh}
              />
              <IconButton
                variant="ghost"
                size="sm"
                label={copied ? "Copied" : "Copy"}
                tooltip={copied ? "Copied" : "Copy"}
                icon={<Icon icon={copied ? Check : Copy} size="sm" />}
                onClick={() => log && copy(log)}
                isDisabled={!log}
              />
              <IconButton
                variant="ghost"
                size="sm"
                label="Clear"
                tooltip="Clear"
                icon={<Icon icon={Trash2} size="sm" />}
                onClick={onClear}
                isDisabled={!log}
              />
            </HStack>
          }
          detail={detail}
        />
      </SettingsCard>
    </VStack>
  );
}
