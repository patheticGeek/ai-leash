// Sanrio: a character theme (its palette, wording and artwork) or None, the
// stock look, and for the selected character an image of the user's own in
// place of its prototype artwork. The app saves the selection and the image;
// this shows them and reports what failed.
import { CHARACTERS, NO_CHARACTER } from "@ai-leash/core/workspace";
import { Avatar } from "@astryxdesign/core/Avatar";
import { Button } from "@astryxdesign/core/Button";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Thumbnail } from "@astryxdesign/core/Thumbnail";
import { Ban, ExternalLink, Heart, Image as ImageIcon } from "lucide-react";
import { useState } from "react";
import { useUiHost } from "../host";
import { SettingsCard, SettingsRow } from "./SettingsCard";

const WALLPAPERS_URL =
  "https://www.sanrio.com/pages/2026-sanrio-character-wallpapers";

export interface CharacterSettingsProps {
  /** The selected character's id, or `NO_CHARACTER`. */
  selectedId: string;
  /** Each character's bundled prototype artwork, by id. */
  defaultArtwork: Readonly<Record<string, string>>;
  /** The selected character's own image, if the user added one. */
  customArtwork: string | null;
  /** The largest image `onChooseImage` takes, in bytes. */
  maxImageSize: number;
  /** Selects a character (or none); rejects with why when it can't. */
  onSelect: (id: string) => Promise<void>;
  /** Saves an image for the selected character; rejects with why not. */
  onChooseImage: (file: File) => Promise<void>;
  onRemoveImage: () => void;
}

function message(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

function ArtworkCard({
  name,
  defaultArtwork,
  customArtwork,
  maxImageSize,
  onChooseImage,
  onRemoveImage,
}: {
  name: string;
  defaultArtwork: string | null;
  customArtwork: string | null;
  maxImageSize: number;
  onChooseImage: (file: File) => Promise<void>;
  onRemoveImage: () => void;
}) {
  const { openExternal } = useUiHost();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const preview = customArtwork ?? defaultArtwork;

  async function choose(file: File | File[] | null) {
    if (!file || Array.isArray(file)) return;
    setError("");
    setSaving(true);
    try {
      await onChooseImage(file);
    } catch (err) {
      setError(message(err));
    }
    setSaving(false);
  }

  return (
    <SettingsCard title="Character artwork">
      <SettingsRow
        title="Your image"
        icon={ImageIcon}
        description="Shown in the nav panel and on a new thread. Add your own image to replace the prototype artwork."
        detail={
          <VStack gap={2}>
            {preview && (
              <HStack gap={2} vAlign="center">
                <Thumbnail src={preview} alt="" label={`${name} artwork`} />
                {customArtwork ? (
                  <Button
                    label="Remove image"
                    variant="secondary"
                    size="sm"
                    isDisabled={saving}
                    onClick={() => {
                      onRemoveImage();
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
              maxSize={maxImageSize}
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
            onClick={() => openExternal(WALLPAPERS_URL)}
          />
        }
      />
    </SettingsCard>
  );
}

export function CharacterSettings({
  selectedId,
  defaultArtwork,
  customArtwork,
  maxImageSize,
  onSelect,
  onChooseImage,
  onRemoveImage,
}: CharacterSettingsProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const selected = CHARACTERS.find((c) => c.id === selectedId);

  async function pick(id: string) {
    setError("");
    setSaving(true);
    try {
      await onSelect(id);
    } catch (err) {
      setError(`Could not save character theme: ${message(err)}`);
    }
    setSaving(false);
  }

  function selectButton(id: string, name: string) {
    const isSelected = selectedId === id;
    return (
      <Button
        label={isSelected ? "Selected" : "Use"}
        aria-label={isSelected ? `${name} selected` : `Use ${name}`}
        size="sm"
        variant={isSelected ? "primary" : "secondary"}
        isDisabled={saving}
        onClick={() => void pick(id)}
      />
    );
  }

  return (
    <VStack gap={5}>
      <SettingsCard title="Who are you today?">
        <SettingsRow
          title="None"
          icon={Ban}
          description="The stock ai leash look."
          control={selectButton(NO_CHARACTER, "None")}
        />
        {CHARACTERS.map((c) => (
          <SettingsRow
            key={c.id}
            title={c.name}
            titleAccessory={
              defaultArtwork[c.id] ? (
                <Avatar
                  src={defaultArtwork[c.id]}
                  name={c.name}
                  size="sm"
                  shape="square"
                  tooltip={false}
                />
              ) : undefined
            }
            icon={Heart}
            description={c.blurb}
            control={selectButton(c.id, c.name)}
          />
        ))}
      </SettingsCard>
      {error && (
        <Text type="supporting" color="secondary" role="alert">
          {error}
        </Text>
      )}
      {selected && (
        <ArtworkCard
          key={selected.id}
          name={selected.name}
          defaultArtwork={defaultArtwork[selected.id] ?? null}
          customArtwork={customArtwork}
          maxImageSize={maxImageSize}
          onChooseImage={onChooseImage}
          onRemoveImage={onRemoveImage}
        />
      )}
      <Text type="supporting" color="secondary">
        Hello Kitty's light palette is inspired by the brand guide. The bundled
        character images are prototype artwork from Sanrio.
      </Text>
    </VStack>
  );
}
