import logoUrl from "@ai-leash/theme/logo.svg";
import { Avatar } from "@astryxdesign/core/Avatar";
import {
  SideNav,
  SideNavCollapseButton,
  SideNavHeading,
} from "@astryxdesign/core/SideNav";
import { HStack } from "@astryxdesign/core/Stack";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { sizeVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, use } from "react";
import { useCharacterTheme } from "../primitives/characterTheme";
import { NavPanelRegionContext } from "../shell/panes";

const styles = stylex.create({
  // The collapse chevron's glyph on the content edge the rows' badges end
  // at: the heading already pads its end like the rows do, and the button's
  // own box centres a 1rem glyph in `--size-element-sm`, which put the
  // chevron that much further in. Pull the box out by that inset.
  collapseButton: {
    marginInlineEnd: `calc((${sizeVars["--size-element-sm"]} - 1rem) / -2)`,
  },
});

// The nav panel's `SideNav` with its heading, resized and collapsed by the
// `WorkspaceShell` above it (a plain, fixed one without a shell). The only
// part that re-renders while the panel's edge is dragged: the rest comes in
// as elements made above.
export function NavPanelFrame({
  buildLabel,
  collapseShortcut,
  footer,
  children,
}: {
  buildLabel?: string | null;
  collapseShortcut?: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  const region = use(NavPanelRegionContext);
  // A character theme's artwork stands in for the logo.
  const { character, artwork } = useCharacterTheme();
  return (
    <SideNav
      aria-label="Threads"
      resizable={region ?? undefined}
      collapsible={region ? { hasButton: false } : undefined}
      header={
        // The collapse toggle sits beside the logo; the heading hides its end
        // slot while collapsed, when the toggle leads the centre's top band.
        <SideNavHeading
          heading="ai leash"
          icon={
            <Avatar
              src={artwork ?? logoUrl}
              name={character?.name ?? "ai leash"}
              size="sm"
              shape="rounded"
              tooltip={false}
            />
          }
          headerEndContent={
            <HStack gap={2} vAlign="center">
              {buildLabel && (
                <Token size="sm" color="orange" label={buildLabel} />
              )}
              <Tooltip
                content={
                  collapseShortcut
                    ? `Collapse nav panel (${collapseShortcut})`
                    : "Collapse nav panel"
                }
                hasHoverIndication={false}
              >
                <SideNavCollapseButton
                  size="sm"
                  label="Collapse nav panel"
                  xstyle={styles.collapseButton}
                />
              </Tooltip>
            </HStack>
          }
        />
      }
      footer={footer}
    >
      {children}
    </SideNav>
  );
}
