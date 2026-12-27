// What the desktop's file tree and the phone's share: a file as a row has it,
// its name tinted by git, and its change's letter.

import type { GitMarker } from "@ai-leash/core/workspace";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import type { TreeRowTone } from "../primitives/TreeRows";

const toneStyles = stylex.create({
  success: { color: colorVars["--color-text-success"] },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
  disabled: { color: colorVars["--color-text-disabled"] },
});

export interface FileEntry {
  // As the app has it, whole on the desktop: the row's id.
  path: string;
  name: string;
  // Its path in the checkout, "/"-separated, a folder's ending in "/": what a
  // mention of it says.
  mentionPath: string;
  isDir: boolean;
  // False for a file the side panel can't show; it still has its menu.
  canOpen: boolean;
  // How a change (or being ignored) tints its name and icon.
  tone?: TreeRowTone;
  // A change's letter at the row's end.
  marker?: GitMarker;
  // A folder's entries; undefined until they're loaded.
  children?: readonly FileEntry[];
}

export interface FileMatch extends FileEntry {
  // The folder it's in, in the checkout; "" at the top.
  folder: string;
}

export function FileName({ entry }: { entry: FileEntry }) {
  return (
    <Text maxLines={1} xstyle={entry.tone && toneStyles[entry.tone]}>
      {entry.name}
    </Text>
  );
}

export function MarkerLetter({
  marker,
  size = "xsm",
}: {
  marker: GitMarker;
  size?: "xsm" | "base";
}) {
  return (
    <Tooltip content={marker.label} hasHoverIndication={false}>
      <Text
        type="code"
        size={size}
        aria-label={marker.label}
        xstyle={toneStyles[marker.tone]}
      >
        {marker.letter}
      </Text>
    </Tooltip>
  );
}
