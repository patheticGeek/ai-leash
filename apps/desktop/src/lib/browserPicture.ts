import type { PagePicture } from "@ai-leash/ui/panels";

/** A picture as Rust sends it (`Frame::to_bytes` in
 * `crates/core/src/browser/frames.rs`): its number and its scale, four bytes
 * each, then the JPEG. */
export function readPicture(bytes: ArrayBuffer): {
  number: number;
  picture: PagePicture;
} {
  const head = new DataView(bytes, 0, 8);
  return {
    number: head.getUint32(0, true),
    picture: {
      image: new Blob([new Uint8Array(bytes, 8)], { type: "image/jpeg" }),
      scale: head.getFloat32(4, true),
    },
  };
}
