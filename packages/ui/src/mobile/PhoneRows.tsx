import { Divider } from "@astryxdesign/core/Divider";
import { Icon, type IconColor, type IconType } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  ChevronRight,
  Circle,
  CircleDot,
  Square,
  SquareCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { rowFocusStyles } from "../primitives/rowActions";
import { useRowList } from "../primitives/useRowList";
import { phoneSizes, phoneText } from "./phone.stylex";
import { phoneRow } from "./phoneRowStyles";

const styles = stylex.create({
  // One line, however long: what's cut is the value, not the row's own name.
  end: { maxWidth: "11rem", minWidth: 0 },
  // Its radio says so. `Item` would also fill it.
  picked: { backgroundColor: "transparent" },
  destructive: { color: colorVars["--color-text-red"] },
  // In line with its parent's name, almost.
  nested: {
    paddingInlineStart: `calc(${spacingVars["--spacing-4"]} + ${phoneSizes.icon})`,
  },
  section: {
    minHeight: phoneSizes.quietRow,
    paddingInlineStart: spacingVars["--spacing-4"],
    paddingInlineEnd: spacingVars["--spacing-1"],
  },
  // As high as its button.
  sectionWithEnd: { minHeight: phoneSizes.touch },
  sectionName: {
    fontSize: phoneText.controlSize,
    lineHeight: phoneText.controlLeading,
  },
  divider: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlock: spacingVars["--spacing-2"],
  },
  note: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlock: spacingVars["--spacing-2"],
  },
});

export interface PhoneRow {
  id: string;
  // In a tree: the row above that it's under.
  parentId?: string;
  // Its name, for a screen reader and typeahead, and what it shows unless
  // there's a `title`.
  label: string;
  title?: ReactNode;
  // What it's the value of, small over it: it makes the row a tall one, as does
  // a second line.
  caption?: string;
  description?: ReactNode;
  descriptionLines?: number;
  icon?: IconType;
  iconColor?: IconColor;
  // In the icon's place.
  startContent?: ReactNode;
  // What's picked now, or a count: at the row's end, on its one line.
  value?: string;
  endContent?: ReactNode;
  // Buttons of its own, at its end: at most two. No tab stops, as no row's are,
  // so where the row leads has them too.
  buttons?: readonly {
    label: string;
    icon: IconType;
    onClick: () => void;
    isDisabled?: boolean;
  }[];
  // It leads on to another page or screen.
  hasChevron?: boolean;
  isDestructive?: boolean;
  isDisabled?: boolean;
  // One to tick, and whether it is.
  isTicked?: boolean;
}

export interface PhoneRowsProps {
  label: string;
  rows: readonly PhoneRow[];
  onActivate: (id: string) => void;
  selectedId?: string | null;
  // Some rows can be under others (`parentId`), one level deep.
  isTree?: boolean;
}

// A list of rows for a thumb: 56px high with one line and 64px with a second,
// as wide as what they're in. One tab stop, as every list is.
export function PhoneRows({
  label,
  rows,
  onActivate,
  selectedId,
  isTree = false,
}: PhoneRowsProps) {
  const list = useRowList({
    ids: rows.map((row) => row.id),
    selectedId,
    selection: selectedId === undefined ? "none" : "selected",
    onActivate,
    role: isTree ? "tree" : "listbox",
  });
  const siblingsOf = ({ parentId }: PhoneRow) =>
    isTree ? rows.filter((row) => row.parentId === parentId) : rows;
  return (
    <VStack
      {...list.listProps}
      aria-label={label}
      aria-multiselectable={
        rows.some((row) => row.isTicked !== undefined) || undefined
      }
    >
      {rows.map((row) => (
        <Item
          key={row.id}
          {...list.getRowProps(row.id, {
            label: row.label,
            posInSet: siblingsOf(row).indexOf(row) + 1,
            setSize: siblingsOf(row).length,
            level: row.parentId ? 2 : 1,
            isDisabled: row.isDisabled,
          })}
          aria-checked={row.isTicked}
          xstyle={[
            rowFocusStyles.ring,
            phoneRow.base,
            !!(row.description || row.caption) && phoneRow.tall,
            !!row.buttons && phoneRow.hasEndButton,
            !!row.parentId && styles.nested,
            row.id === selectedId && styles.picked,
          ]}
          isSelected={row.id === selectedId}
          isDisabled={row.isDisabled}
          startContent={
            row.startContent ??
            (row.icon && (
              <Icon
                icon={row.icon}
                size="lg"
                color={
                  row.isDestructive ? "error" : (row.iconColor ?? "secondary")
                }
              />
            ))
          }
          label={
            row.isDestructive ? (
              <Text xstyle={styles.destructive}>{row.title ?? row.label}</Text>
            ) : row.caption ? (
              <VStack>
                <Text type="supporting" color="secondary" maxLines={1}>
                  {row.caption}
                </Text>
                <Text maxLines={1}>{row.title ?? row.label}</Text>
              </VStack>
            ) : (
              (row.title ?? row.label)
            )
          }
          labelLines={
            typeof (row.title ?? "") === "string" && !row.caption
              ? 1
              : undefined
          }
          description={row.description}
          descriptionLines={row.descriptionLines ?? 2}
          endContent={
            row.value || row.endContent || row.buttons || row.hasChevron ? (
              <HStack
                gap={row.buttons ? 0 : 2}
                align="center"
                xstyle={styles.end}
              >
                {row.value && (
                  <Text
                    type="supporting"
                    color="secondary"
                    maxLines={1}
                    hasTabularNumbers
                  >
                    {row.value}
                  </Text>
                )}
                {row.endContent}
                {row.buttons?.map(({ label, icon, onClick, isDisabled }) => (
                  <IconButton
                    key={label}
                    variant="ghost"
                    size="lg"
                    tabIndex={-1}
                    label={label}
                    icon={<Icon icon={icon} size="lg" color="secondary" />}
                    isDisabled={isDisabled}
                    onClick={(e) => {
                      // Not also the row's own.
                      e.stopPropagation();
                      onClick();
                    }}
                  />
                ))}
                {row.hasChevron && (
                  <Icon icon={ChevronRight} size="md" color="secondary" />
                )}
              </HStack>
            ) : undefined
          }
          onClick={() => {
            if (!row.isDisabled) onActivate(row.id);
          }}
        />
      ))}
    </VStack>
  );
}

export interface RadioRow {
  value: string;
  name: string;
  // What shows, when it's more than the name.
  title?: ReactNode;
  description?: ReactNode;
  endContent?: ReactNode;
  buttons?: PhoneRow["buttons"];
  isDisabled?: boolean;
}

/** Rows to pick one of, with a radio on each. */
export function RadioRows({
  label,
  rows,
  value,
  onChange,
}: {
  label: string;
  rows: readonly RadioRow[];
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <PhoneRows
      label={label}
      selectedId={value ?? null}
      onActivate={onChange}
      rows={rows.map(({ value: id, name, ...row }) => ({
        ...row,
        id,
        label: name,
        icon: id === value ? CircleDot : Circle,
        iconColor: id === value ? "primary" : "secondary",
      }))}
    />
  );
}

export interface CheckRow {
  id: string;
  label: string;
  // What shows, when it's more than the label.
  title?: ReactNode;
  description?: ReactNode;
  descriptionLines?: number;
  buttons?: PhoneRow["buttons"];
  isDisabled?: boolean;
}

/** Rows to tick any of. */
export function CheckRows({
  label,
  rows,
  ticked,
  onTick,
}: {
  label: string;
  rows: readonly CheckRow[];
  ticked: ReadonlySet<string>;
  onTick: (id: string, isTicked: boolean) => void;
}) {
  return (
    <PhoneRows
      label={label}
      onActivate={(id) => onTick(id, !ticked.has(id))}
      rows={rows.map((row) => {
        const isTicked = ticked.has(row.id);
        return {
          ...row,
          isTicked,
          icon: isTicked ? SquareCheck : Square,
          iconColor: isTicked && !row.isDisabled ? "primary" : "secondary",
        };
      })}
    />
  );
}

/** A row that's a switch. */
export function SwitchRow({
  label,
  description,
  icon,
  value,
  onChange,
  isDisabled,
}: {
  label: string;
  description?: string;
  icon?: IconType;
  value: boolean;
  onChange: (value: boolean) => void;
  isDisabled?: boolean;
}) {
  return (
    <HStack
      align="center"
      xstyle={[phoneRow.base, !!description && phoneRow.tall]}
    >
      {icon && <Icon icon={icon} size="lg" color="secondary" />}
      <StackItem size="fill">
        <Switch
          label={label}
          description={description}
          value={value}
          onChange={(next) => onChange(next)}
          isDisabled={isDisabled}
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
        />
      </StackItem>
    </HStack>
  );
}

/** The name of a part of a sheet or a screen, over its rows. */
export function PhoneSection({
  title,
  end,
  children,
}: {
  title: string;
  // At most a button.
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <VStack>
      <HStack
        align="center"
        xstyle={[styles.section, !!end && styles.sectionWithEnd]}
      >
        <StackItem size="fill">
          <Text
            as="h2"
            weight="medium"
            color="secondary"
            maxLines={1}
            xstyle={styles.sectionName}
          >
            {title}
          </Text>
        </StackItem>
        {end}
      </HStack>
      {children}
    </VStack>
  );
}

/** Between two groups of rows. */
export function PhoneDivider() {
  return (
    <VStack xstyle={styles.divider}>
      <Divider />
    </VStack>
  );
}

/** A line or two of explanation, in line with the rows around it. */
export function PhoneNote({ children }: { children: ReactNode }) {
  return (
    <VStack xstyle={styles.note}>
      <Text type="supporting" color="secondary">
        {children}
      </Text>
    </VStack>
  );
}
