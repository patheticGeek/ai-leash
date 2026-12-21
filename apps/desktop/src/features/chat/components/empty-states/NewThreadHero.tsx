import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Folder, FolderPlus, MessageSquare, Sparkles } from "lucide-react";
import { useState } from "react";
import { pickAndAddProject } from "@/app/projectActions";
import { isUsable, useBackends } from "@/data/backends";
import { usePreference } from "@/data/preferences";
import AgentSetupCard from "@/features/settings/AgentSetupCard";
import { pickHint } from "@/lib/newThreadHints";
import { useAppStore } from "@/store";

const ADD_PROJECT = "\0add-project";
const NO_PROJECT = "\0no-project";

// The heading's project name is a picker: a ghost, label-less Selector
// inline in the heading ("No project" first, then recent projects with
// their paths, then "Add project…"). Picking a project starts a fresh draft there
// (`startNewConversation`), which re-targets the checkout bar under the
// composer and the "starts with" row; "Add project…" is the native folder
// picker (`pickAndAddProject`), which starts one in the new project. "No
// project" starts a chat with no project (`null`), in the home folder.
function ProjectPicker({ projectRoot }: { projectRoot: string | null }) {
  const recentProjects = useAppStore((s) => s.recentProjects);
  const startNewConversation = useAppStore((s) => s.startNewConversation);
  // The open project may not be in the recent list (yet); still show it.
  const projects =
    projectRoot === null || recentProjects.some((p) => p.path === projectRoot)
      ? recentProjects
      : [
          {
            path: projectRoot,
            name: projectRoot.split(/[\\/]/).pop() || projectRoot,
          },
          ...recentProjects,
        ];
  return (
    <Selector
      label="Project"
      isLabelHidden
      variant="ghost"
      size="lg"
      value={projectRoot ?? NO_PROJECT}
      onChange={(v) => {
        if (v === ADD_PROJECT) void pickAndAddProject();
        else if (v === NO_PROJECT) {
          if (projectRoot !== null) void startNewConversation(null);
        } else if (v && v !== projectRoot) void startNewConversation(v);
      }}
      options={[
        {
          value: NO_PROJECT,
          label: "No project",
          description: "A chat in your home folder",
          icon: MessageSquare,
        },
        { type: "divider" as const },
        ...(projects.length > 0
          ? [
              {
                type: "section" as const,
                title: "Recent projects",
                options: projects.map((p) => ({
                  value: p.path,
                  label: p.name,
                  description: p.path,
                  icon: Folder,
                })),
              },
              { type: "divider" as const },
            ]
          : []),
        { value: ADD_PROJECT, label: "Add project…", icon: FolderPlus },
      ]}
      renderValue={(o) => (
        <Text type="large" as="span">
          {o.label}
        </Text>
      )}
    />
  );
}

// The `ai-chat-landing` template's greeting + display headline, above the
// composer on the "new thread" screen (a conversation with no message sent
// yet). `ChatPanel` lays out the column.
export default function NewThreadHero({
  projectRoot,
  onPrefill,
}: {
  projectRoot: string | null;
  // Puts text in the message box (the actions hint).
  onPrefill: (text: string) => void;
}) {
  const showHints = usePreference("showNewThreadHints");
  const noAgent = !useBackends().some(isUsable);
  const openSettings = useAppStore((s) => s.openSettings);
  // One hint per opening of the screen.
  const [hint] = useState(() => pickHint());
  return (
    <VStack gap={1}>
      {/* In a narrow pane the picker drops to its own line rather than
          squeezing "New thread in" onto two. */}
      <HStack gap={1} vAlign="center" wrap="wrap">
        <Icon icon={Sparkles} size="md" color="accent" />
        <Text type="large" as="h2" textWrap="nowrap">
          New thread in
        </Text>
        <ProjectPicker projectRoot={projectRoot} />
      </HStack>
      <Text type="display-2" as="h1">
        What should the agent work on?
      </Text>
      {noAgent && <AgentSetupCard onAdd={() => openSettings("agents")} />}
      {showHints && !noAgent && (
        <Text type="supporting" color="secondary">
          {hint.text}{" "}
          <Link
            type="supporting"
            onClick={() =>
              hint.prefill
                ? onPrefill(hint.prefill)
                : openSettings(hint.panel, hint.setting)
            }
          >
            {hint.linkLabel}
          </Link>
        </Text>
      )}
    </VStack>
  );
}
