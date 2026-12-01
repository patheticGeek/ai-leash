// Character: a Sanrio-style colour theme. "None" is the stock ai-leash look.
import { Button } from "@astryxdesign/core/Button";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Ban, ExternalLink, Heart, Image as ImageIcon } from "lucide-react";
import { useState } from "react";
import {
  CHARACTERS,
  NO_CHARACTER,
  setCharacter,
  useCharacterId,
} from "../../../lib/character";
import {
  defaultCharacterArtwork,
  MAX_CHARACTER_ARTWORK_SIZE,
  removeCharacterArtwork,
  saveCharacterArtwork,
  useCharacterArtwork,
} from "../../../lib/characterArtwork";
import { SettingsCard, SettingsRow } from "../SettingsCard";

const styles = stylex.create({
  artwork: {
    height: spacingVars["--spacing-12"],
    maxWidth: `calc(2 * ${spacingVars["--spacing-12"]})`,
    width: "auto",
    objectFit: "contain",
  },
  characterPreview: {
    width: spacingVars["--spacing-6"],
    height: spacingVars["--spacing-6"],
    objectFit: "contain",
  },
});

function ArtworkSettings({ characterId }: { characterId: string }) {
  const artwork = useCharacterArtwork(characterId);
  const defaultArtwork = defaultCharacterArtwork(characterId);
  const preview = artwork ?? defaultArtwork;
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [linkError, setLinkError] = useState("");

  async function choose(file: File | File[] | null) {
    if (!file || Array.isArray(file)) return;
    setError("");
    setSaving(true);
    try {
      await saveCharacterArtwork(characterId, file);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setSaving(false);
  }

  return (
    <SettingsCard title="Character artwork">
      <SettingsRow
        title="Your image"
        icon={ImageIcon}
        description="Shown in the sidebar and on a new thread. Add your own image to replace the prototype artwork."
        detail={
          <VStack gap={2}>
            {preview && (
              <HStack gap={2} vAlign="center">
                <img src={preview} alt="" {...stylex.props(styles.artwork)} />
                {artwork ? (
                  <Button
                    label="Remove image"
                    variant="secondary"
                    size="sm"
                    isDisabled={saving}
                    onClick={() => {
                      removeCharacterArtwork(characterId);
                      setError("");
                    }}
                  />
                ) : (
                  <Text type="supporting" color="secondary">
                    Sanrio prototype artwork
                  </Text>
                )}
              </HStack>
            )}
            <FileInput
              label="Choose character image"
              value={null}
              onChange={(file) => void choose(file)}
              accept="image/png,image/jpeg,image/webp"
              maxSize={MAX_CHARACTER_ARTWORK_SIZE}
              isDisabled={saving}
              description="PNG, JPEG or WebP, up to 1 MB. Stored locally for this character."
              status={error ? { type: "error", message: error } : undefined}
            />
          </VStack>
        }
      />
      <SettingsRow
        title="Find artwork"
        icon={ExternalLink}
        description="Sanrio offers character wallpapers. Check its terms before using them."
        control={
          <Button
            label="Sanrio wallpapers"
            variant="secondary"
            size="sm"
            icon={<Icon icon={ExternalLink} size="sm" />}
            onClick={() => {
              setLinkError("");
              void openUrl(
                "https://www.sanrio.com/pages/2026-sanrio-character-wallpapers",
              ).catch(() =>
                setLinkError(
                  "Could not open the wallpapers page in your browser.",
                ),
              );
            }}
          />
        }
        detail={
          linkError ? (
            <Text type="supporting" color="secondary" role="alert">
              {linkError}
            </Text>
          ) : undefined
        }
      />
    </SettingsCard>
  );
}

export default function CharacterSettingsTab() {
  const current = useCharacterId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pick = async (id: string) => {
    setError("");
    setSaving(true);
    try {
      await setCharacter(id);
    } catch (err) {
      setError(`Could not save character theme: ${String(err)}`);
    }
    setSaving(false);
  };
  return (
    <VStack gap={5}>
      <SettingsCard title="Who are you today?">
        <SettingsRow
          title="None"
          icon={Ban}
          description="The stock ai leash look."
          control={
            <Button
              label={current === NO_CHARACTER ? "Selected" : "Use"}
              size="sm"
              variant={current === NO_CHARACTER ? "primary" : "secondary"}
              isDisabled={saving}
              onClick={() => void pick(NO_CHARACTER)}
            />
          }
        />
        {CHARACTERS.map((c) => (
          <SettingsRow
            key={c.id}
            title={c.name}
            titleAccessory={
              <img
                src={defaultCharacterArtwork(c.id) ?? undefined}
                alt=""
                {...stylex.props(styles.characterPreview)}
              />
            }
            icon={Heart}
            description={c.blurb}
            control={
              <Button
                label={current === c.id ? "Selected" : "Use"}
                size="sm"
                variant={current === c.id ? "primary" : "secondary"}
                isDisabled={saving}
                onClick={() => void pick(c.id)}
              />
            }
          />
        ))}
      </SettingsCard>
      {error && (
        <Text type="supporting" color="secondary" role="alert">
          {error}
        </Text>
      )}
      {current !== NO_CHARACTER && (
        <ArtworkSettings key={current} characterId={current} />
      )}
      <Text type="supporting" color="secondary">
        Hello Kitty's light palette is inspired by the brand guide. The bundled
        character images are prototype artwork from Sanrio.
      </Text>
    </VStack>
  );
}
