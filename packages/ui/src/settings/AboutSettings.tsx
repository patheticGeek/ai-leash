// About: the wordmark and tagline, then a Build card (version, commit, app
// id) and a Links card (source, website), opened in the system browser.

import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  ExternalLink,
  Fingerprint,
  FolderGit2,
  GitCommitHorizontal,
  Globe,
  Tag,
} from "lucide-react";
import { useUiHost } from "../host";
import Logo from "../primitives/Logo";
import { SettingsCard, SettingsRow } from "./SettingsCard";

const GITHUB_URL = "https://github.com/patheticGeek/ai-leash";
const WEBSITE_URL = "https://patheticgeek.dev";

function OpenButton({
  label,
  url,
  size,
}: {
  label: string;
  url: string;
  size: "sm" | "lg";
}) {
  const { openExternal } = useUiHost();
  return (
    <Button
      variant="ghost"
      size={size}
      label={label}
      icon={<Icon icon={ExternalLink} size="sm" />}
      onClick={() => openExternal(url)}
    />
  );
}

export function AboutSettings({
  version,
  commit,
  appId,
}: {
  /** Left out until the app has read it. */
  version?: string;
  commit: string;
  appId?: string;
}) {
  const value = (text: string) => <Text color="secondary">{text}</Text>;

  return (
    <VStack gap={5}>
      <VStack gap={2}>
        <Logo size="lg" />
        <Text color="secondary">
          An agentic harness for local and external coding agents
        </Text>
      </VStack>
      <SettingsCard title="Build">
        <SettingsRow
          title="Version"
          icon={Tag}
          control={value(version ?? "…")}
        />
        <SettingsRow
          title="Commit"
          icon={GitCommitHorizontal}
          control={value(commit)}
        />
        <SettingsRow
          title="App id"
          icon={Fingerprint}
          control={value(appId ?? "…")}
        />
      </SettingsCard>
      <AboutLinks />
    </VStack>
  );
}

/** Where AI Leash lives, opened in the system browser. Also the phone app's. */
export function AboutLinks({
  buttonSize = "sm",
}: {
  // "lg" for a finger.
  buttonSize?: "sm" | "lg";
}) {
  return (
    <SettingsCard title="Links">
      <SettingsRow
        title="Source code"
        icon={FolderGit2}
        description="github.com/patheticGeek/ai-leash"
        control={<OpenButton label="Open" url={GITHUB_URL} size={buttonSize} />}
      />
      <SettingsRow
        title="Website"
        icon={Globe}
        description="patheticgeek.dev"
        control={
          <OpenButton label="Open" url={WEBSITE_URL} size={buttonSize} />
        }
      />
    </SettingsCard>
  );
}
