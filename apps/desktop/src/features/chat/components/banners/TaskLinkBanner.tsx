import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { colorVars, radiusVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Link2 } from "lucide-react";
import { useConversation } from "../../../../data/conversations";
import { useAppStore } from "../../../../store";
import { useConversationTask } from "../../hooks/useConversationTask";

const styles = stylex.create({
  // One quiet line at the end of the dock, only as wide as it needs. It sits
  // over the transcript scrolling under the floating composer, so it carries
  // a surface backdrop like the checkout pickers (`PickerTrigger`). Button's
  // hover fill is a layer over that, so it still shows.
  row: {
    alignSelf: "flex-end",
    backgroundColor: colorVars["--color-background-surface"],
    borderRadius: radiusVars["--radius-element"],
  },
});

// A board task's chat the project chat started: it reports back there
// with `send_message` when it's done (nothing is forwarded on its own; see
// `board::messaging`). The line is a button that opens the project chat.
// A muted line above the message box, not a banner: it's state, not
// something that needs doing. A task the user started shows nothing.
export default function TaskLinkBanner({
  sessionId,
}: {
  sessionId: string | null;
}) {
  const task = useConversationTask(sessionId);
  const projectRoot = useConversation(sessionId)?.projectRoot;
  const openProjectBoard = useAppStore((s) => s.openProjectBoard);
  if (!task || task.status === "done" || !task.startedByProject) return null;
  return (
    <HStack vAlign="center" xstyle={styles.row}>
      <Button
        variant="ghost"
        size="sm"
        label="Reports to the project chat"
        icon={<Icon icon={Link2} size="sm" />}
        tooltip="Open the project chat"
        isDisabled={!projectRoot}
        onClick={() => projectRoot && void openProjectBoard(projectRoot)}
      />
    </HStack>
  );
}
