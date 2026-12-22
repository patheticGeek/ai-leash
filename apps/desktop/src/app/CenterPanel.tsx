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
import { TabBody } from "../features/tabs/TabContent";
import TabStrip from "../features/tabs/TabStrip";
import TopBand from "../features/tabs/TopBand";
import { useTabDropArea } from "../features/tabs/useTabDnd";
import { useAppStore } from "../store";
import { useNavPanelCollapseContext } from "./navPanelCollapse";
import { pickAndAddProject } from "./projectActions";
import { CentreBandEnd, CentreBandStart } from "./TopBar";

const styles = stylex.create({
  fill: { height: "100%" },
  // The tab body: takes what the tab strip leaves, and is the positioning
  // context for tab content that overlays it.
  body: { position: "relative", flex: 1, minHeight: 0 },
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

function NoProjectState() {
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
            onClick={() => void pickAndAddProject()}
          />
          <Button
            variant="secondary"
            label="New thread"
            icon={<SquarePen size={15} />}
            onClick={() =>
              void useAppStore.getState().startNewProjectlessThread()
            }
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

// The centre pane: its top band (its tabs, or where you are when there are
// none, then the palette, actions and panel toggle — see `TopBand`), then
// the selected tab's body.
export default function CenterPanel() {
  const navPanelCollapse = useNavPanelCollapseContext();
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const hasDraft = useAppStore((s) => s.draft !== null);
  const threadTabs = useAppStore((s) => s.threadTabs);
  const activeThreadTabId = useAppStore((s) => s.activeThreadTabId);
  const activateTab = useAppStore((s) => s.activateTab);
  const dropRef = useTabDropArea("center");

  const bandStart = <CentreBandStart navPanelCollapse={navPanelCollapse} />;

  if (!activeThreadId && !hasDraft) {
    return (
      <VStack xstyle={styles.fill}>
        <TopBand start={bandStart} end={<CentreBandEnd />} />
        <VStack xstyle={styles.body}>
          <NoProjectState />
        </VStack>
      </VStack>
    );
  }

  return (
    <VStack ref={dropRef} xstyle={styles.fill}>
      <TabStrip
        label="Thread tabs"
        tabs={threadTabs}
        value={activeThreadTabId}
        onSelect={activateTab}
        startContent={bandStart}
        endContent={<CentreBandEnd />}
      />
      <VStack xstyle={styles.body}>
        {/* On a board every tab can move to the side panel, leaving none. */}
        {threadTabs.length === 0 ? (
          <Center padding={6} xstyle={styles.fill}>
            <EmptyState
              icon={<Icon icon={PanelsTopLeft} size="lg" color="secondary" />}
              title="No tabs here"
              description="Drag a tab here from the side panel to show it in the middle of the window."
            />
          </Center>
        ) : (
          <TabBody
            tabs={threadTabs}
            activeId={activeThreadTabId}
            area="center"
          />
        )}
      </VStack>
    </VStack>
  );
}
