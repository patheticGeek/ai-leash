import type { PermissionRequestPayload } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ShieldAlert } from "lucide-react";
import { useContext, useState } from "react";
import { CodeBlock } from "../primitives";
import PlanApproval from "./PlanApproval";
import PromptCard, { PromptButton } from "./PromptCard";
import { TouchPromptsContext } from "./promptContext";
import {
  currentPromptIndex,
  stepPromptIndex,
  truncateLines,
} from "./promptKeys";

export interface PermissionPromptProps {
  // Every request waiting on this thread, its own and its sub-agents',
  // oldest first. Nothing renders without one.
  requests: PermissionRequestPayload[];
  // `requestId`: the request on screen, which the user may have stepped to.
  // `feedback`: what to change, with a plan that's turned down.
  onRespond: (approved: boolean, requestId: string, feedback?: string) => void;
  // Approves one that can be for good (`canAlwaysAllow`) from now on. Without
  // it, that isn't offered.
  onAlwaysAllow?: (requestId: string) => void;
  // On the phone, which has its plans here: the computer takes the feedback.
  canRejectWithFeedback?: boolean;
  // The last one was answered, so the composer is about to be back: where
  // the app puts the focus.
  onAnswered?: () => void;
}

// The header's short label, by kind.
const KIND_HEADING: Partial<Record<PermissionRequestPayload["kind"], string>> =
  {
    shell: "Wants to run a command",
    edit: "Wants to edit a file",
    acp: "Wants to use a tool",
    // On the desktop, shown here only where no plan view answers it (a side
    // thread, a sub-agent); the phone has `PlanApproval` for any.
    plan: "Wants to start on a plan",
    site: "Wants to open a website",
  };

// A long command or diff shows this many lines until "Show all".
const COLLAPSED_LINES = 12;

const styles = stylex.create({
  // The agent's reason in full, its line breaks kept (plain text).
  reason: { whiteSpace: "pre-wrap" },
});

// The permission ask, in the composer's place on its card surface (see
// `PromptCard`). Always shown while there's a request (no open/close state
// of its own); the app decides *whether* to render it. A thread's own
// request and its sub-agents' can wait at once: they're stepped through with
// `[`/`]`.
export default function PermissionPrompt({
  requests,
  ...props
}: PermissionPromptProps) {
  if (requests.length === 0) return null;
  return <PermissionQueue queue={requests} {...props} />;
}

function PermissionQueue({
  queue,
  onRespond,
  onAlwaysAllow,
  canRejectWithFeedback = false,
  onAnswered,
}: Omit<PermissionPromptProps, "requests"> & {
  queue: PermissionRequestPayload[];
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const index = currentPromptIndex(
    queue.map((r) => r.id),
    selectedId,
  );
  const shown = queue[index] ?? queue[0];

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const isExpanded = expandedId === shown.id;
  const detail = isExpanded
    ? { text: shown.detail, hiddenLines: 0 }
    : truncateLines(shown.detail, COLLAPSED_LINES);

  function answered() {
    if (queue.length <= 1) onAnswered?.();
  }
  function respond(approved: boolean, feedback?: string) {
    onRespond(approved, shown.id, ...(feedback ? [feedback] : []));
    answered();
  }
  function allowAlways() {
    onAlwaysAllow?.(shown.id);
    answered();
  }

  // In number-key order. An ACP agent's own options collapse to allow-once (or
  // allow-always if that's all it offers) and a cancel (`acp/permissions.rs`),
  // so its requests have no "always".
  const hasAlways = Boolean(shown.canAlwaysAllow && onAlwaysAllow);
  const options = [
    () => respond(true),
    ...(hasAlways ? [allowAlways] : []),
    () => respond(false),
  ];

  const isSubAgent = shown.ownerThreadId != null;
  const who = isSubAgent ? "A sub-agent" : "The agent";
  // A plain shell request's title is just "Run shell command": the command
  // itself is the detail. Others name their target ("Edit src/app.ts"), and
  // so do the terminal tools' shell requests ("Run command in the
  // background", "Type into background terminal `npm run dev`").
  const target =
    shown.kind === "shell" && shown.title === "Run shell command"
      ? null
      : shown.title;

  const allow = (
    <PromptButton
      variant="primary"
      label="Allow once"
      tooltip="Allow once (Enter or 1)"
      keys="enter"
      onClick={() => respond(true)}
    />
  );
  const always = hasAlways && (
    <PromptButton
      variant="secondary"
      label="Always allow"
      tooltip="Always allow (2)"
      keys="2"
      onClick={allowAlways}
    />
  );
  const deny = (
    <PromptButton
      variant="secondary"
      label="Deny"
      tooltip={`Deny (Esc or ${options.length})`}
      keys="escape"
      onClick={() => respond(false)}
    />
  );
  // The phone has the safe one away from the thumb.
  const isTouch = useContext(TouchPromptsContext);
  const from = isSubAgent ? "from a sub-agent" : undefined;
  const place = {
    index,
    count: queue.length,
    onStep: (delta: 1 | -1) =>
      setSelectedId(
        queue[stepPromptIndex(index, queue.length, delta)]?.id ?? null,
      ),
  };

  if (isTouch && shown.kind === "plan") {
    return (
      <PlanApproval
        key={shown.id}
        requestId={shown.id}
        plan={shown.detail}
        detail={from}
        queue={place}
        canGiveFeedback={canRejectWithFeedback}
        onAnswer={respond}
      />
    );
  }

  return (
    <PromptCard
      promptId={shown.id}
      icon={ShieldAlert}
      label="Permission request"
      // A host can be newer than its client, and ask for a kind of its own.
      heading={KIND_HEADING[shown.kind] ?? "Wants permission"}
      detail={from}
      announcement={`${who} needs approval: ${shown.title}. Enter allows once, Escape denies.`}
      queue={place}
      optionCount={options.length}
      onKeyAction={(action) => {
        if (action.type === "primary") respond(true);
        else if (action.type === "refuse") respond(false);
        else if (action.type === "option") options[action.index]?.();
      }}
      actions={
        isTouch ? (
          <>
            {deny}
            {always}
            {allow}
          </>
        ) : (
          <>
            {allow}
            {always}
            {deny}
          </>
        )
      }
    >
      <VStack gap={1.5}>
        {target && (
          <Text type="code" size="sm" maxLines={1}>
            {target}
          </Text>
        )}
        {shown.detail && (
          <CodeBlock
            code={detail.text}
            language={shown.kind === "shell" ? "bash" : "plaintext"}
            // An edit's detail is "+ added" / "- removed" / "  context" lines.
            isDiff={shown.kind === "edit"}
            isWrapped={shown.kind !== "edit"}
            hasLanguageLabel={false}
            size="sm"
            width="100%"
            maxHeight="40vh"
          />
        )}
        {detail.hiddenLines > 0 && (
          <Button
            variant="ghost"
            size="sm"
            label={`Show all (${detail.hiddenLines} more ${detail.hiddenLines === 1 ? "line" : "lines"})`}
            onClick={() => setExpandedId(shown.id)}
          />
        )}
        {shown.reason && (
          <Text
            size={isTouch ? undefined : "sm"}
            color="secondary"
            xstyle={styles.reason}
          >
            {shown.reason}
          </Text>
        )}
      </VStack>
    </PromptCard>
  );
}
