import { Icon } from "@astryxdesign/core/Icon";
import * as stylex from "@stylexjs/stylex";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { PanelRows } from "../panels/PanelRows";

const styles = stylex.create({
  // Keeps the names lined up.
  hidden: { visibility: "hidden" },
});

/** Rows to pick one of, with a check on the one that is. */
export function CheckRows({
  label,
  rows,
  value,
  onChange,
}: {
  label: string;
  rows: readonly {
    value: string;
    name: string;
    // What shows, when it's more than the name.
    title?: ReactNode;
    description?: string;
    endContent?: ReactNode;
    isDisabled?: boolean;
  }[];
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <PanelRows
      label={label}
      isInset={false}
      selectedId={value ?? null}
      onActivate={onChange}
      rows={rows.map((row) => ({
        id: row.value,
        label: row.name,
        title: row.title,
        description: row.description,
        endContent: row.endContent,
        isDisabled: row.isDisabled,
        startContent: (
          <Icon
            icon={Check}
            color="accent"
            xstyle={row.value !== value && styles.hidden}
          />
        ),
      }))}
    />
  );
}
