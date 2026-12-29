import { formatDuration, uiBlocksToText } from "@ai-leash/core/text";
import { spendFigures } from "@ai-leash/core/transcript";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { Check, Copy, RotateCcw } from "lucide-react";
import { useCopyToClipboard } from "../primitives/useCopyToClipboard";
import type { ReplyDetails } from "../thread/threadSurface";
import { PhoneFacts } from "./PhoneFacts";
import { PhoneDivider, PhoneRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

// What there is to do with a reply, and to know of the turn it ended.
export function ReplySheet({
  isOpen,
  onClose,
  reply,
  onRetry,
}: {
  isOpen: boolean;
  onClose: () => void;
  reply: ReplyDetails;
  // Left out when it can't be asked for anew.
  onRetry?: () => void;
}) {
  const { copy, copied } = useCopyToClipboard();
  const { text, time, model, workedFor, report } = reply;
  const denials = report?.permissionDenials ?? 0;
  const compactions = report?.compactions ?? 0;
  const facts = [
    { name: "Model", value: model },
    {
      name: "Worked for",
      value: workedFor === undefined ? undefined : formatDuration(workedFor),
    },
    { name: "Turn cost", value: spendFigures(report).join(" · ") },
    { name: "Permission denials", value: denials > 0 ? `${denials}` : null },
    {
      name: "Compacted",
      value:
        compactions === 1
          ? "Once"
          : compactions > 1
            ? `${compactions} times`
            : null,
    },
    {
      name: "Sent",
      value: (
        <Timestamp type="body" color="primary" value={time} format="time" />
      ),
    },
  ];
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Reply">
      <PhoneRows
        label="Reply"
        rows={[
          {
            id: "copy",
            label: copied ? "Copied" : "Copy",
            icon: copied ? Check : Copy,
          },
          ...(onRetry
            ? [{ id: "retry", label: "Retry", icon: RotateCcw }]
            : []),
        ]}
        onActivate={(id) => {
          if (id === "copy") {
            copy(uiBlocksToText(text));
            return;
          }
          onRetry?.();
          onClose();
        }}
      />
      <PhoneDivider />
      <PhoneFacts label="About this reply" facts={facts} />
    </PhoneSheet>
  );
}
