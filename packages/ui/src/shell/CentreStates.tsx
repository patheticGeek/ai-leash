// What the centre's pane shows when there's no tab to show.

import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import {
  borderVars,
  colorVars,
  radiusVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { FolderOpen, PanelsTopLeft, SquarePen } from "lucide-react";

const styles = stylex.create({
  fill: { height: "100%" },
  // The folder glyph's tile above the welcome heading.
  iconTile: {
    width: spacingVars["--spacing-12"],
    height: spacingVars["--spacing-12"],
    marginBlockEnd: spacingVars["--spacing-2"],
    borderRadius: radiusVars["--radius-container"],
    backgroundColor: colorVars["--color-background-muted"],
    boxShadow: `inset 0 0 0 ${borderVars["--border-width"]} ${colorVars["--color-accent-muted"]}`,
  },
  eyebrow: { textTransform: "uppercase", letterSpacing: "0.18em" },
});

// The start screen: no project open, and no new thread started.
export function WelcomeState({
  onAddProject,
  onNewThread,
}: {
  onAddProject: () => void;
  onNewThread: () => void;
}) {
  return (
    <Center padding={6} xstyle={styles.fill}>
      <VStack gap={3} hAlign="center" maxWidth={512}>
        <Center xstyle={styles.iconTile}>
          <Icon icon={FolderOpen} size="lg" color="accent" />
        </Center>
        <Text
          type="supporting"
          size="xsm"
          weight="medium"
          color="accent"
          xstyle={styles.eyebrow}
        >
          Welcome to ai-leash
        </Text>
        <Heading level={1} justify="center">
          Start with a project
        </Heading>
        <Text color="secondary" justify="center">
          Open a local folder to give your agent context, tools, and a thread
          that stays with the project. Or start a thread with no project, for a
          general question.
        </Text>
        <HStack gap={2} paddingBlock={3} hAlign="center" wrap="wrap">
          <Button
            variant="primary"
            label="Open a project folder"
            icon={<FolderOpen size={15} />}
            onClick={onAddProject}
          />
          <Button
            variant="secondary"
            label="New thread"
            icon={<SquarePen size={15} />}
            onClick={onNewThread}
          />
        </HStack>
        <Text type="supporting" size="xsm" color="secondary">
          You can also use New thread and Add project at the top of the nav
          panel.
        </Text>
      </VStack>
    </Center>
  );
}

// A board whose tabs have all been moved to the side panel.
export function NoTabsState() {
  return (
    <Center padding={6} xstyle={styles.fill}>
      <EmptyState
        icon={<Icon icon={PanelsTopLeft} size="lg" color="secondary" />}
        title="No tabs here"
        description="Drag a tab here from the side panel to show it in the middle of the window."
      />
    </Center>
  );
}
