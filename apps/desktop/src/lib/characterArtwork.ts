// Each character's artwork: the bundled prototype image, or one the user
// added in Settings > Sanrio, kept in localStorage as a data URL (never sent
// to an agent).
import { CHARACTERS } from "@ai-leash/core/workspace";
import { useSyncExternalStore } from "react";
import cinnamorollArtwork from "../assets/cinnamoroll.png";
import helloKittyArtwork from "../assets/hello-kitty.png";
import keroppiArtwork from "../assets/keroppi.png";
import kuromiArtwork from "../assets/kuromi.png";
import myMelodyArtwork from "../assets/my-melody.png";
import pochaccoArtwork from "../assets/pochacco.png";
import pompompurinArtwork from "../assets/pompompurin.png";
import { notifyCharacterChanged, subscribeCharacter } from "./character";
import { LS_KEYS } from "./localStorageKeys";

export const MAX_CHARACTER_ARTWORK_SIZE = 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const DEFAULT_ARTWORK = new Map([
  ["hello-kitty", helloKittyArtwork],
  ["my-melody", myMelodyArtwork],
  ["kuromi", kuromiArtwork],
  ["cinnamoroll", cinnamorollArtwork],
  ["pompompurin", pompompurinArtwork],
  ["pochacco", pochaccoArtwork],
  ["keroppi", keroppiArtwork],
]);

function artworkKey(characterId: string) {
  if (!CHARACTERS.some((character) => character.id === characterId)) {
    throw new Error("Select a character before adding artwork.");
  }
  return `${LS_KEYS.characterArtworkPrefix}${characterId}`;
}

export function getCharacterArtwork(characterId: string) {
  if (!CHARACTERS.some((character) => character.id === characterId))
    return null;
  return localStorage.getItem(artworkKey(characterId));
}

export function useCharacterArtwork(characterId: string) {
  return useSyncExternalStore(subscribeCharacter, () =>
    getCharacterArtwork(characterId),
  );
}

/** Every character's bundled artwork, by id. */
export const DEFAULT_CHARACTER_ARTWORK: Readonly<Record<string, string>> =
  Object.fromEntries(DEFAULT_ARTWORK);

export function defaultCharacterArtwork(characterId: string) {
  return DEFAULT_ARTWORK.get(characterId) ?? null;
}

export function getCharacterImage(characterId: string) {
  return (
    getCharacterArtwork(characterId) ?? defaultCharacterArtwork(characterId)
  );
}

export function useCharacterImage(characterId: string) {
  return useSyncExternalStore(subscribeCharacter, () =>
    getCharacterImage(characterId),
  );
}

export function removeCharacterArtwork(characterId: string) {
  localStorage.removeItem(artworkKey(characterId));
  notifyCharacterChanged();
}

export async function saveCharacterArtwork(characterId: string, file: File) {
  const key = artworkKey(characterId);
  if (!IMAGE_TYPES.has(file.type)) {
    throw new Error("Choose a PNG, JPEG, or WebP image.");
  }
  if (file.size > MAX_CHARACTER_ARTWORK_SIZE) {
    throw new Error("Choose an image smaller than 1 MB.");
  }
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.onabort = () =>
      reject(new Error("Reading the image was cancelled."));
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read the image."));
    };
    reader.readAsDataURL(file);
  });
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("This image could not be decoded."));
    image.src = data;
  });
  try {
    localStorage.setItem(key, data);
  } catch {
    throw new Error("Could not save the image. Check available local storage.");
  }
  notifyCharacterChanged();
}
