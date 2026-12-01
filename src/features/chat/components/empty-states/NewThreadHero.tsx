import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Folder, FolderPlus, Heart, Sparkles } from "lucide-react";
import { useState } from "react";
import { pickAndAddProject } from "@/app/projectActions";
import { useBackends } from "@/data/backends";
import { usePreference } from "@/data/preferences";
import AgentSetupCard from "@/features/settings/AgentSetupCard";
import { CHARACTERS, useCharacterId } from "@/lib/character";
import { useCharacterImage } from "@/lib/characterArtwork";
import { pickHint } from "@/lib/newThreadHints";
import { useAppStore } from "@/store";

const ADD_PROJECT = "\0add-project";

const styles = stylex.create({
  artwork: {
    display: "block",
    alignSelf: "flex-start",
    width: "auto",
    maxWidth: "100%",
    maxHeight: `calc(3 * ${spacingVars["--spacing-12"]})`,
    height: "auto",
  },
});

// The heading's project name is a picker: a ghost, label-less Selector
// inline in the heading (recent projects with their paths, then "Add
// project…"). Picking a project starts a fresh draft there
// (`startNewConversation`), which re-targets the checkout bar under the
// composer and the "starts with" row; "Add project…" is the native folder
// picker (`pickAndAddProject`), which starts one in the new project.
function ProjectPicker({ projectRoot }: { projectRoot: string }) {
  const recentProjects = useAppStore((s) => s.recentProjects);
  const startNewConversation = useAppStore((s) => s.startNewConversation);
  // The open project may not be in the recent list (yet); still show it.
  const projects = recentProjects.some((p) => p.path === projectRoot)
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
      value={projectRoot}
      onChange={(v) => {
        if (v === ADD_PROJECT) void pickAndAddProject();
        else if (v && v !== projectRoot) void startNewConversation(v);
      }}
      options={[
        {
          type: "section",
          title: "Recent projects",
          options: projects.map((p) => ({
            value: p.path,
            label: p.name,
            description: p.path,
            icon: Folder,
          })),
        },
        { type: "divider" },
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
  projectRoot: string;
  // Puts text in the message box (the actions hint).
  onPrefill: (text: string) => void;
}) {
  const character = useCharacterId();
  const artwork = useCharacterImage(character);
  const selected = CHARACTERS.find((item) => item.id === character);
  const showHints = usePreference("showNewThreadHints");
  const noAgent = !useBackends().some((b) => b.enabled);
  const openSettings = useAppStore((s) => s.openSettings);
  // One hint per opening of the screen.
  const [hint] = useState(() => pickHint());
  return (
    <VStack gap={selected || artwork ? 2 : 1}>
      {artwork && (
        <img src={artwork} alt="" {...stylex.props(styles.artwork)} />
      )}
      <HStack gap={1} vAlign="center" wrap={selected ? "wrap" : undefined}>
        <Icon icon={selected ? Heart : Sparkles} size="md" color="accent" />
        <Text type="large" as="h2">
          {selected ? `${selected.name} · New thread in` : "New thread in"}
        </Text>
        <ProjectPicker projectRoot={projectRoot} />
      </HStack>
      <Text type="display-2" as="h1">
        {selected?.headline ?? "What should the agent work on?"}
      </Text>
      {selected && (
        <Text type="supporting" color="secondary">
          {selected.greeting}
        </Text>
      )}
      {noAgent && <AgentSetupCard onAdd={() => openSettings("agents")} />}
      {showHints && !noAgent && (
        <Text type="supporting" color="secondary">
          {hint.text}{" "}
          <Link
            type="supporting"
            onClick={() =>
              hint.prefill
                ? onPrefill(hint.prefill)
                : openSettings(hint.panel === "agents" ? "agents" : "chat")
            }
          >
            {hint.linkLabel}
          </Link>
        </Text>
      )}
    </VStack>
  );
}
