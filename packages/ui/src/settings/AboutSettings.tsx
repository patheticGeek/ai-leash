// About: the wordmark and tagline, then a Build card (version, commit, app
// id) and a Links card (source, website), opened in the system browser.

import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  ExternalLink,
  Fingerprint,
  GitCommitHorizontal,
  Tag,
} from "lucide-react";
import { useUiHost } from "../host";
import Logo from "../primitives/Logo";
import { ABOUT_LINKS } from "./links";
import { SettingsCard, SettingsRow } from "./SettingsCard";

function OpenButton({ label, url }: { label: string; url: string }) {
  const { openExternal } = useUiHost();
  return (
    <Button
      variant="ghost"
      size="sm"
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
      <SettingsCard title="Links">
        {ABOUT_LINKS.map(({ title, icon, description, url }) => (
          <SettingsRow
            key={url}
            title={title}
            icon={icon}
            description={description}
            control={<OpenButton label="Open" url={url} />}
          />
        ))}
      </SettingsCard>
    </VStack>
  );
}
