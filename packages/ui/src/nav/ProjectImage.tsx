import { Avatar } from "@astryxdesign/core/Avatar";

// The image a project's folder uses as its icon, at a row's start.
export function ProjectImage({
  src,
  name,
  size,
}: {
  src: string;
  name: string;
  // In pixels, as the row's other icons.
  size: 16 | 24;
}) {
  return (
    <Avatar
      src={src}
      name={name}
      alt=""
      size={size}
      shape="rounded"
      tooltip={false}
    />
  );
}
