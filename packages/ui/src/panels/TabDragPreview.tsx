import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import type { LucideIcon } from "lucide-react";
import { floatingLayer } from "../primitives/overlayWatch";
import { clipTitle } from "./tabTitle";

const styles = stylex.create({
  // As big as the tab picked up (the drag overlay sizes itself to it), with
  // no overflow to scroll.
  ghost: {
    cursor: "grabbing",
    width: "100%",
    height: "100%",
    overflow: "hidden",
  },
});

// The tab under the pointer while it's dragged: its own contents (its icon
// and title, at the strip's size), lifted onto a floating layer with an
// elevation. Not a real one-tab TabList: the overlay takes the dragged tab's
// exact box, which a TabList's own padding overflows, so it would show a
// scroll arrow and cut the title.
export function TabDragPreview({
  title,
  icon,
}: {
  title: string;
  icon: LucideIcon;
}) {
  return (
    <Card {...floatingLayer} padding={0} elevation="med" xstyle={styles.ghost}>
      <HStack gap={1.5} paddingInline={2} vAlign="center" height="100%">
        <Icon icon={icon} size="sm" color="secondary" />
        <Text type="label" size="xsm" maxLines={1}>
          {clipTitle(title)}
        </Text>
      </HStack>
    </Card>
  );
}
