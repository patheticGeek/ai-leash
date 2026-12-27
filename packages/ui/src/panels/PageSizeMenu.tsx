import type { BrowserDevice, BrowserPageSize } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { IconButton } from "@astryxdesign/core/IconButton";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Popover } from "@astryxdesign/core/Popover";
import { RadioList, RadioListItem } from "@astryxdesign/core/RadioList";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, MonitorSmartphone, RotateCwSquare } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import MetaText from "../primitives/MetaText";
import {
  type Box,
  customSize,
  MAX_PAGE_SIZE,
  MIN_PAGE_SIZE,
  sizeOnDevice,
} from "./pageSize";

const styles = stylex.create({
  list: {
    maxHeight: "18rem",
    overflowY: "auto",
    padding: spacingVars["--spacing-2"],
  },
  form: { padding: spacingVars["--spacing-3"] },
  name: { width: "5rem", flexShrink: 0 },
  row: { minHeight: "1.75rem" },
});

interface PageSizeMenuProps {
  size: BrowserPageSize | null;
  devices: BrowserDevice[];
  /** The tab's room for the page; null before it's measured. */
  box: Box | null;
  /** How big the page is drawn. */
  zoom: number;
  onSize: (size: BrowserPageSize | null) => void;
  /** It has a size of its own whatever its tab's: an agent's page. */
  isAlwaysSized?: boolean;
  /** Only how big it's drawn can be chosen. */
  isZoomOnly?: boolean;
}

// Under this the toolbar has no room for the size beside the address.
const NARROW = 440;

const inWords = ({ width, height }: Box) => `${width} × ${height}`;

/** The page's size: the tab's, a device's or one of the user's own. */
export function PageSizeMenu(props: PageSizeMenuProps) {
  const { size, box, zoom } = props;
  const [isOpen, setIsOpen] = useState(false);
  const isNarrow = box !== null && box.width < NARROW;
  const label = size
    ? `Page size: ${size.device ?? "custom"}, ${inWords(size)}, shown at ${Math.round(zoom * 100)}%`
    : "Page size: fit tab";
  return (
    <Popover
      label="Page size"
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      placement="below"
      alignment="end"
      width="19rem"
      padding={0}
      hasCloseButton={isOpen}
      // Anew each time, so it opens at what's picked.
      content={
        isOpen &&
        (props.isZoomOnly && size ? (
          <VStack xstyle={styles.form}>
            <ZoomRow size={size} onSize={props.onSize} />
          </VStack>
        ) : (
          <PageSizeForm {...props} />
        ))
      }
    >
      <Button
        // On, though there's no room to say what.
        variant={size && isNarrow ? "secondary" : "ghost"}
        size="sm"
        label={label}
        tooltip={label}
        isIconOnly={!size || isNarrow}
        icon={<MonitorSmartphone size={13} />}
      >
        {size && !isNarrow && (
          <Text type="supporting" hasTabularNumbers>
            {inWords(size)}
          </Text>
        )}
      </Button>
    </Popover>
  );
}

const FIT = "fit";
const CUSTOM = "custom";
// No device is called that.
const deviceKey = (name: string) => `device:${name}`;

function PageSizeForm({
  size,
  devices,
  box,
  onSize,
  isAlwaysSized,
}: PageSizeMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const picked = devices.find((device) => device.name === size?.device);
  const [hasMore, setHasMore] = useState(picked?.isCommon === false);
  const room = box ?? { width: MIN_PAGE_SIZE, height: MIN_PAGE_SIZE };

  // After the popover gave the first one focus.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const radio = listRef.current?.querySelector<HTMLElement>(":checked");
      radio?.focus();
      radio?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function pick(key: string) {
    if (key === FIT) onSize(null);
    else if (key === CUSTOM) onSize(customSize(size, room));
    else {
      const device = devices.find(({ name }) => deviceKey(name) === key);
      if (device) onSize(sizeOnDevice(device));
    }
  }

  const rows = (heading: string, list: BrowserDevice[]) => (
    <>
      <Text type="supporting" color="secondary">
        {heading}
      </Text>
      {list.map((device) => (
        <RadioListItem
          key={device.name}
          value={deviceKey(device.name)}
          label={device.name}
          endContent={<MetaText color="secondary">{inWords(device)}</MetaText>}
        />
      ))}
    </>
  );
  const common = devices.filter((device) => device.isCommon);
  const key = size?.device ? deviceKey(size.device) : size ? CUSTOM : FIT;

  return (
    <VStack>
      <VStack ref={listRef} xstyle={styles.list}>
        <RadioList
          label="Page size"
          isLabelHidden
          size="sm"
          width="100%"
          value={key}
          onChange={pick}
        >
          {!isAlwaysSized && <RadioListItem value={FIT} label="Fit tab" />}
          <RadioListItem value={CUSTOM} label="Custom" />
          {rows(
            "Phones",
            common.filter((device) => device.kind === "phone"),
          )}
          {rows(
            "Tablets and displays",
            common.filter((device) => device.kind !== "phone"),
          )}
          {hasMore &&
            rows(
              "More devices",
              devices.filter((device) => !device.isCommon),
            )}
        </RadioList>
        {!hasMore && (
          <HStack>
            <Button
              variant="ghost"
              size="sm"
              label="More devices"
              icon={<ChevronDown size={13} />}
              onClick={() => setHasMore(true)}
            />
          </HStack>
        )}
      </VStack>
      <Divider />
      <VStack gap={2} xstyle={styles.form}>
        <SizeRow size={size} room={room} onSize={onSize} />
        {size && (
          <SizedRows
            size={size}
            ownScale={picked?.scale ?? window.devicePixelRatio}
            onSize={onSize}
          />
        )}
      </VStack>
    </VStack>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <HStack gap={2} vAlign="center" xstyle={styles.row}>
      <Text type="supporting" color="secondary" xstyle={styles.name}>
        {name}
      </Text>
      {children}
    </HStack>
  );
}

function SizeRow({
  size,
  room,
  onSize,
}: Pick<PageSizeMenuProps, "size" | "onSize"> & { room: Box }) {
  const shown = customSize(size, room);
  const field = (label: string, side: "width" | "height") => (
    <NumberInput
      label={label}
      isLabelHidden
      size="sm"
      width="4.5rem"
      isIntegerOnly
      hasNumberSteppers={false}
      min={MIN_PAGE_SIZE}
      max={MAX_PAGE_SIZE}
      value={shown[side]}
      onChange={(length) => onSize({ ...shown, [side]: length })}
    />
  );
  return (
    <Row name="Size">
      {field("Width", "width")}
      <Text type="supporting" color="secondary">
        ×
      </Text>
      {field("Height", "height")}
      <IconButton
        variant="ghost"
        size="sm"
        label="Rotate"
        tooltip="Rotate"
        isDisabled={!size}
        icon={<RotateCwSquare size={13} />}
        onClick={() =>
          size && onSize({ ...size, width: size.height, height: size.width })
        }
      />
    </Row>
  );
}

// What there's to say once the page has a size of its own.
function SizedRows({
  size,
  ownScale,
  onSize,
}: {
  size: BrowserPageSize;
  /** The device's, or the screen's. */
  ownScale: number;
  onSize: (size: BrowserPageSize) => void;
}) {
  const scales = [...new Set([1, 2, 3, ownScale, size.scale])];
  scales.sort((a, b) => a - b);
  return (
    <>
      <Row name="Pixel ratio">
        <StackItem size="fill">
          <SegmentedControl
            label="Pixel ratio"
            size="sm"
            value={String(size.scale)}
            onChange={(scale) => onSize({ ...size, scale: Number(scale) })}
          >
            {scales.map((scale) => (
              <SegmentedControlItem
                key={scale}
                value={String(scale)}
                label={`${Number(scale.toFixed(3))}×`}
              />
            ))}
          </SegmentedControl>
        </StackItem>
      </Row>
      <ZoomRow size={size} onSize={onSize} />
      <Row name="Touch">
        <Switch
          label="Touch"
          isLabelHidden
          size="sm"
          value={size.hasTouch}
          onChange={(hasTouch) => onSize({ ...size, hasTouch })}
        />
      </Row>
    </>
  );
}

function ZoomRow({
  size,
  onSize,
}: {
  size: BrowserPageSize;
  onSize: (size: BrowserPageSize) => void;
}) {
  return (
    <Row name="Zoom">
      <StackItem size="fill">
        <SegmentedControl
          label="Zoom"
          size="sm"
          value={String(size.zoom ?? FIT)}
          onChange={(zoom) =>
            onSize({ ...size, zoom: zoom === FIT ? null : Number(zoom) })
          }
        >
          <SegmentedControlItem value={FIT} label="Fit" />
          <SegmentedControlItem value="0.5" label="50%" />
          <SegmentedControlItem value="0.75" label="75%" />
          <SegmentedControlItem value="1" label="100%" />
        </SegmentedControl>
      </StackItem>
    </Row>
  );
}
