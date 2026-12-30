import { CharacterSettings } from "@ai-leash/ui/settings";
import { setCharacter, useCharacterId } from "../../../lib/character";
import {
  DEFAULT_CHARACTER_ARTWORK,
  MAX_CHARACTER_ARTWORK_SIZE,
  removeCharacterArtwork,
  saveCharacterArtwork,
  useCharacterArtwork,
} from "../../../lib/characterArtwork";

// Settings > Sanrio: the selection is the backend's (`setCharacter`), a
// character's own image this machine's localStorage.
export default function CharacterPanel() {
  const selectedId = useCharacterId();
  return (
    <CharacterSettings
      selectedId={selectedId}
      defaultArtwork={DEFAULT_CHARACTER_ARTWORK}
      customArtwork={useCharacterArtwork(selectedId)}
      maxImageSize={MAX_CHARACTER_ARTWORK_SIZE}
      onSelect={setCharacter}
      onChooseImage={(file) => saveCharacterArtwork(selectedId, file)}
      onRemoveImage={() => removeCharacterArtwork(selectedId)}
    />
  );
}
