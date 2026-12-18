import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  colorVars,
  radiusVars,
  shadowVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ZoomIn, ZoomOut } from "lucide-react";
import type { ReactNode } from "react";
import { MAX_ZOOM, MIN_ZOOM, stepZoom, type Zoom } from "../lib/zoom";

const styles = stylex.create({
  // Floats over the content's bottom-right corner, clear of its scrollbar,
  // like the editor's Preview/Source switch at the top: the viewer keeps
  // all of the pane. Solid backing so it reads over any image.
  bar: {
    position: "absolute",
    bottom: spacingVars["--spacing-2"],
    right: spacingVars["--spacing-4"],
    zIndex: 1,
    maxWidth: `calc(100% - 2 * ${spacingVars["--spacing-4"]})`,
    paddingInlineStart: spacingVars["--spacing-2"],
    backgroundColor: colorVars["--color-background-popover"],
    borderRadius: radiusVars["--radius-element"],
    boxShadow: shadowVars["--shadow-low"],
  },
  info: { minWidth: 0 },
});

/** The bottom bar of the side panel's image and PDF viewers: what's shown
 * (size, page) at its start, then the zoom controls. */
export function MediaBar({
  label,
  info,
  children,
}: {
  label: string;
  info: string;
  children: ReactNode;
}) {
  return (
    <HStack
      role="toolbar"
      aria-label={label}
      gap={1}
      vAlign="center"
      xstyle={styles.bar}
    >
      <Text
        type="supporting"
        color="secondary"
        maxLines={1}
        hasTabularNumbers
        xstyle={styles.info}
      >
        {info}
      </Text>
      {children}
    </HStack>
  );
}

/** Zoom out / in, and Fit or the file's own size (100%). `scale` is what's
 * shown now, so stepping from Fit starts where Fit is. */
export function ZoomControls({
  zoom,
  scale,
  fitLabel = "Fit",
  onZoom,
}: {
  zoom: Zoom;
  scale: number;
  fitLabel?: string;
  onZoom: (zoom: Zoom) => void;
}) {
  return (
    <>
      <Button
        label="Zoom out"
        tooltip="Zoom out (-)"
        variant="ghost"
        size="sm"
        isIconOnly
        icon={<Icon icon={ZoomOut} size="sm" />}
        isDisabled={scale <= MIN_ZOOM}
        onClick={() => onZoom(stepZoom(scale, -1))}
      />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {`${Math.round(scale * 100)}%`}
      </Text>
      <Button
        label="Zoom in"
        tooltip="Zoom in (+)"
        variant="ghost"
        size="sm"
        isIconOnly
        icon={<Icon icon={ZoomIn} size="sm" />}
        isDisabled={scale >= MAX_ZOOM}
        onClick={() => onZoom(stepZoom(scale, 1))}
      />
      <SegmentedControl
        label="Zoom"
        size="sm"
        value={zoom === "fit" ? "fit" : zoom === 1 ? "actual" : ""}
        onChange={(v) => onZoom(v === "fit" ? "fit" : 1)}
      >
        <SegmentedControlItem value="fit" label={fitLabel} />
        <SegmentedControlItem value="actual" label="100%" />
      </SegmentedControl>
    </>
  );
}
