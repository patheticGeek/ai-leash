// The side panel: the tabs the scene needs (the project thread beside its
// board; a thread's diff, sub-agents and side thread), and the one shown.

import type { DemoThreadState } from "@ai-leash/core/demo";
import type { DiffSourceKind, SubAgentJob } from "@ai-leash/core/workspace";
import {
  ActionsPanel,
  DiffPanel,
  type StripTab,
  SubAgentsPanel,
  TabStrip,
} from "@ai-leash/ui/panels";
import { Pane, SidePanel, TopBand } from "@ai-leash/ui/shell";
import {
  SubAgentPanel,
  ThreadTranscript,
  useHostClock,
} from "@ai-leash/ui/thread";
import {
  Bot,
  FileDiff,
  MessageSquare,
  MessagesSquare,
  Zap,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { diffOf } from "./diff";
import { ACTIONS, checkoutOf, threadById } from "./project";
import { reviewOf } from "./review";
import { ThreadView } from "./ThreadView";
import type { Demo } from "./useDemo";

const NOTHING_RUNS = "Nothing really runs in this demo.";
const nothing = () => {};

function tabsOf(demo: Demo, subAgents: SubAgentJob[]): StripTab[] {
  const actions: StripTab = { id: "actions", title: "Actions", icon: Zap };
  if (demo.isBoard) {
    return [
      { id: "project", title: "Project thread", icon: MessageSquare },
      actions,
    ];
  }
  const running = subAgents.filter((a) => a.status === "running").length;
  const { subAgentId } = demo.visitor;
  const opened = subAgents.find((a) => a.subThreadId === subAgentId);
  const side = sideThreadOf(demo);
  return [
    ...(side
      ? [{ id: "side", title: side.meta.title, icon: MessagesSquare }]
      : []),
    { id: "diff", title: "Diff", icon: FileDiff },
    {
      id: "sub-agents",
      title: "Sub-agents",
      icon: Bot,
      count: running || undefined,
    },
    actions,
    ...(opened
      ? [
          {
            id: `sub-agent:${opened.subThreadId}`,
            title: opened.description,
            icon: Bot,
            isClosable: true,
          },
        ]
      : []),
  ];
}

// The side thread beside the scene's own thread; another thread has none.
function sideThreadOf({ shown, scene, thread }: Demo): DemoThreadState | null {
  if (!shown.sideThread || thread.meta.id !== scene.thread.id) return null;
  return shown.threads[shown.sideThread];
}

// What the scene is about just now, until the visitor picks a tab: a side
// thread, the sub-agents while one works, else the diff.
function defaultTab(demo: Demo, subAgents: SubAgentJob[]): string {
  if (demo.isBoard) return "project";
  if (sideThreadOf(demo)) return "side";
  return subAgents.some((a) => a.status === "running") ? "sub-agents" : "diff";
}

export function SidePane({
  demo,
  subAgents,
  bandEnd,
}: {
  demo: Demo;
  subAgents: SubAgentJob[];
  // Given where only one pane fits: it's the whole workspace then, not a panel
  // beside the centre, and this is the way back.
  bandEnd?: ReactNode;
}) {
  const tabs = tabsOf(demo, subAgents);
  const picked = demo.visitor.sideTab;
  const tab = tabs.some((t) => t.id === picked)
    ? (picked as string)
    : defaultTab(demo, subAgents);
  const pane = (
    <Pane
      band={
        <TopBand
          end={bandEnd}
          start={
            <TabStrip
              label="Side panel tabs"
              hasScrollArrows={false}
              tabs={tabs}
              value={tab}
              onSelect={(sideTab) => demo.change({ sideTab })}
              onClose={() => demo.change({ subAgentId: null, sideTab: null })}
            />
          }
        />
      }
    >
      <SideTab demo={demo} tab={tab} subAgents={subAgents} />
    </Pane>
  );
  return bandEnd ? pane : <SidePanel>{pane}</SidePanel>;
}

function SideTab({
  demo,
  tab,
  subAgents,
}: {
  demo: Demo;
  tab: string;
  subAgents: SubAgentJob[];
}): ReactNode {
  const { thread, say } = demo;
  const { id } = thread.meta;
  switch (tab) {
    case "project":
      return (
        <ThreadView demo={demo} thread={thread} subAgents={[]} isCompact />
      );
    case "side": {
      const side = sideThreadOf(demo);
      const number = threadById(id)?.taskNumber;
      return (
        side && (
          <ThreadView
            demo={demo}
            thread={side}
            subAgents={[]}
            isCompact
            sideOf={number ? `Task ${number}` : `“${thread.meta.title}”`}
          />
        )
      );
    }
    case "diff":
      return <Diff demo={demo} />;
    case "sub-agents":
      return <SubAgents demo={demo} subAgents={subAgents} />;
    case "actions":
      return (
        <ActionsPanel
          actions={ACTIONS}
          hasProject
          onRetry={nothing}
          onToggle={() => say(NOTHING_RUNS)}
          onOpenOutput={() => say(NOTHING_RUNS)}
          onSave={async () => say("The app saves it to the project.")}
          onDelete={() => say("The app deletes it from the project.")}
        />
      );
    default: {
      const agent = subAgents.find((a) => tab.endsWith(`:${a.subThreadId}`));
      return (
        agent && (
          <SubAgentPanel
            status={agent.status}
            model={agent.model}
            transcript={
              <ThreadTranscript
                isCompact
                entries={demo.shown.subAgents[agent.subThreadId]?.entries ?? []}
                sending={agent.status === "running"}
              />
            }
          />
        )
      );
    }
  }
}

function SubAgents({
  demo,
  subAgents,
}: {
  demo: Demo;
  subAgents: SubAgentJob[];
}) {
  const isRunning = subAgents.some((a) => a.status === "running");
  const now = useHostClock(isRunning ? 1000 : null);
  return (
    <SubAgentsPanel
      subAgents={subAgents}
      now={now}
      onRetry={nothing}
      onOpen={({ subThreadId }) =>
        demo.change({
          subAgentId: subThreadId,
          sideTab: `sub-agent:${subThreadId}`,
        })
      }
      onStop={() => demo.say(NOTHING_RUNS)}
      onDelete={() => demo.say("The app deletes it with its messages.")}
    />
  );
}

function Diff({ demo }: { demo: Demo }) {
  const [source, setSource] = useState<DiffSourceKind>("uncommitted");
  const { thread } = demo;
  const { path } = checkoutOf(thread.meta.id);
  const changes = diffOf(thread.state.entries, path);
  // The script opens files too, one after the other.
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(new Set());
  const [lastShown, setLastShown] = useState<string | null>(null);
  if (thread.diffPath !== lastShown) {
    setLastShown(thread.diffPath);
    if (thread.diffPath) setOpenPaths(new Set(openPaths).add(thread.diffPath));
  }
  return (
    <DiffPanel
      source={source}
      onSourceChange={setSource}
      diff={{ base: "main", files: changes.map(({ file }) => file) }}
      onRetry={nothing}
      openPaths={openPaths}
      onOpenPathsChange={setOpenPaths}
      hunksOf={({ path }) => ({
        status: "ready",
        hunks: changes.find(({ file }) => file.path === path)?.hunks ?? [],
      })}
      canOpenFile={() => false}
      onOpenFile={nothing}
      review={reviewOf(demo, thread)}
    />
  );
}
