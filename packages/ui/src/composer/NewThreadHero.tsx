import { Avatar } from "@astryxdesign/core/Avatar";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  Folder,
  FolderPlus,
  Heart,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCharacterTheme } from "../primitives/characterTheme";

const ADD_PROJECT = "\0add-project";
const NO_PROJECT = "\0no-project";

export interface HeroProject {
  path: string;
  name: string;
}

interface ProjectPickerProps {
  // The project the thread is for; null for one with no project.
  projectRoot: string | null;
  recentProjects: readonly HeroProject[];
  // Starts over in another project, or with none (null).
  onSelectProject: (path: string | null) => void;
  onAddProject: () => void;
}

// The heading's project name is a picker: a ghost, label-less Selector
// inline in the heading ("No project" first, then recent projects with
// their paths, then "Add project…").
function ProjectPicker({
  projectRoot,
  recentProjects,
  onSelectProject,
  onAddProject,
}: ProjectPickerProps) {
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
        if (v === ADD_PROJECT) onAddProject();
        else if (v === NO_PROJECT) {
          if (projectRoot !== null) onSelectProject(null);
        } else if (v && v !== projectRoot) onSelectProject(v);
      }}
      options={[
        {
          value: NO_PROJECT,
          label: "No project",
          description: "A thread in your home folder",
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

// A tip under the headline, ending in a link when there's somewhere to go.
export interface HeroHint {
  text: string;
  link?: { label: string; onFollow: () => void };
}

export interface NewThreadHeroProps extends ProjectPickerProps {
  hint?: HeroHint | null;
  // Shown instead of the hint: what to do first (no agent set up yet).
  setup?: ReactNode;
}

// The `ai-thread-landing` template's greeting + display headline, above the
// composer on the "new thread" screen (a thread with no message sent yet).
// `ThreadPanel` lays out the column. A character theme
// (`CharacterThemeContext`) adds its artwork above, its name to the heading,
// its own headline, and its greeting above the hint.
export default function NewThreadHero({
  hint,
  setup,
  ...picker
}: NewThreadHeroProps) {
  const { character, artwork } = useCharacterTheme();
  return (
    <VStack gap={character ? 2 : 1}>
      {artwork && (
        <Avatar
          src={artwork}
          name={character?.name ?? "Character"}
          size="xl"
          shape="square"
          tooltip={false}
        />
      )}
      {/* In a narrow pane the picker drops to its own line rather than
          squeezing "New thread in" onto two. */}
      <HStack gap={1} vAlign="center" wrap="wrap">
        <Icon icon={character ? Heart : Sparkles} size="md" color="accent" />
        <Text type="large" as="h2" textWrap="nowrap">
          {character ? `${character.name} · New thread in` : "New thread in"}
        </Text>
        <ProjectPicker {...picker} />
      </HStack>
      <Text type="display-2" as="h1">
        {character?.headline ?? "What should the agent work on?"}
      </Text>
      {setup}
      {character && !setup && (
        <Text type="supporting" color="secondary">
          {character.greeting}
        </Text>
      )}
      {hint && !setup && (
        <Text type="supporting" color="secondary">
          {hint.text}
          {hint.link && (
            <>
              {" "}
              <Link type="supporting" onClick={hint.link.onFollow}>
                {hint.link.label}
              </Link>
            </>
          )}
        </Text>
      )}
    </VStack>
  );
}
