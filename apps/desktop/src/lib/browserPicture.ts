// The DOM half of standing a picture in for a Browser tab's page
// (`browserPages.ts`).

export interface Picture {
  url: string;
  release: () => void;
}

/** A page's picture, decoded, so it's on screen as soon as it's drawn. */
export async function loadPicture(bytes: ArrayBuffer): Promise<Picture> {
  const url = URL.createObjectURL(new Blob([bytes]));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return { url, release: () => URL.revokeObjectURL(url) };
}

// No frames come while the window is minimised.
const NO_FRAMES_MS = 100;

/** Resolves once what React has just been given is on screen: the frame that
 * draws it has been and gone. */
export function painted(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, NO_FRAMES_MS);
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}
