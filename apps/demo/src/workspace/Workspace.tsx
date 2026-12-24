// The whole workspace, from a scene's state: the desktop app's layout, made
// of the same views.

import { ActionsSplitButton, TabStrip } from "@ai-leash/ui/panels";
import {
  ExpandNavPanelButton,
  Pane,
  SidePanelToggle,
  TopBand,
  WorkspaceShell,
} from "@ai-leash/ui/shell";
import { MessageSquare, SquareKanban } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BoardPane } from "./BoardPane";
import { NavPane } from "./NavPane";
import { paneAt, useIsNarrow } from "./narrow";
import { Palette } from "./Palette";
import { Phone } from "./Phone";
import { ACTIONS } from "./project";
import { SidePane } from "./SidePane";
import { subAgentsAt, threadName } from "./sceneData";
import { shortcutText } from "./shortcuts";
import { ThreadView } from "./ThreadView";
import type { Demo } from "./useDemo";

export function Workspace({
  demo,
  isFramed,
  banner,
}: {
  demo: Demo;
  isFramed: boolean;
  // The demo's own strip, above the workspace.
  banner?: ReactNode;
}) {
  const { scene, run, thread, isBoard, position } = demo;
  const [isSidePanelOpen, setSidePanelOpen] = useState(true);
  const isNarrow = useIsNarrow();
  const { id } = thread.meta;
  const subAgents = subAgentsAt(scene, id, position);
  // A scene starts from nothing, even one that follows on the same thread.
  const key = `${run}:${id}`;
  const isNew = !isBoard && thread.state.entries.length === 0;
  const isSideShown = isNarrow
    ? (demo.visitor.pane ?? paneAt(scene, position)) === "side"
    : isSidePanelOpen;
  const showSide = (isOpen: boolean) => {
    setSidePanelOpen(isOpen);
    demo.change({ pane: isOpen ? "side" : "centre" });
  };
  const sideToggle = (
    <SidePanelToggle
      isOpen={isSideShown}
      onOpenChange={showSide}
      shortcut={shortcutText("sidePanel")}
    />
  );
  const sidePane = isSideShown && (
    <SidePane
      key={key}
      demo={demo}
      subAgents={subAgents}
      bandEnd={isNarrow && sideToggle}
    />
  );
  return (
    <WorkspaceShell
      banner={banner}
      navPanel={!isNarrow && <NavPane demo={demo} />}
      centre={
        (isNarrow && sidePane) || (
          <Pane
            band={
              <TopBand
                start={
                  <>
                    {!isNarrow && (
                      <ExpandNavPanelButton
                        shortcut={shortcutText("navPanel")}
                      />
                    )}
                    <TabStrip
                      label="Thread tabs"
                      tabs={[
                        isBoard
                          ? { id, title: "Board", icon: SquareKanban }
                          : {
                              id,
                              title: isNew ? "New thread" : threadName(thread),
                              icon: MessageSquare,
                            },
                      ]}
                      value={id}
                      onSelect={() => {}}
                      onClose={() => {}}
                    />
                  </>
                }
                end={
                  <>
                    {!isNarrow && (
                      <ActionsSplitButton
                        actions={ACTIONS}
                        onToggle={async () =>
                          demo.say("Nothing really runs in this demo.")
                        }
                      />
                    )}
                    {sideToggle}
                  </>
                }
              />
            }
          >
            {isBoard ? (
              <BoardPane key={key} demo={demo} />
            ) : (
              <ThreadView
                key={key}
                demo={demo}
                thread={thread}
                subAgents={subAgents}
              />
            )}
          </Pane>
        )
      }
      sidePanel={!isNarrow && sidePane}
    >
      <Phone demo={demo} isNarrow={isNarrow} />
      <Palette
        demo={demo}
        isFramed={isFramed}
        isSidePanelOpen={isSideShown}
        onSidePanelOpenChange={showSide}
      />
    </WorkspaceShell>
  );
}
