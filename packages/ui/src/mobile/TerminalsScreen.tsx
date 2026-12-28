import { formatDuration } from "@ai-leash/core/text";
import type { BackgroundTerminal } from "@ai-leash/core/types";
import { bgTerminalState } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import {
  CircleArrowUp,
  Lock,
  Plus,
  Square,
  SquareTerminal,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { useHostClock } from "../thread/useHostClock";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { PhoneRows, PhoneSection } from "./PhoneRows";
import { splitReason } from "./splitReason";

/** A shell of the user's in the checkout, whichever device opened it. */
export interface PhoneShell {
  id: string;
  // What the desktop would call its tab.
  title: string;
  // A program is running in it.
  isBusy: boolean;
}

export interface TerminalsScreenProps {
  connection: MobileConnection;
  // Whose checkout it is: a thread's title, or a project's name.
  subtitle: string;
  // Why this computer has nothing to show here at all.
  cannotOpen?: string;
  // Why terminals can't be used from this phone, which only Read & write can.
  cannotUse?: string;
  // The agent's background terminals, the latest first. Undefined until
  // they're known.
  terminals: readonly BackgroundTerminal[] | undefined;
  // The user's own, oldest first. Undefined until they're known.
  shells: readonly PhoneShell[] | undefined;
  // Starts another. Left out where this computer can't.
  onNew?: () => void;
  onOpenShell: (id: string) => void;
  onCloseShell: (id: string) => void;
  // Why there are none, or none newer.
  error: string | null;
  onReload: () => void;
  onOpen: (id: string) => void;
  onStop: (id: string) => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// A checkout's terminals on the phone.
export function TerminalsScreen({
  connection,
  subtitle,
  cannotOpen,
  cannotUse,
  terminals,
  shells,
  onNew,
  onOpenShell,
  onCloseShell,
  error,
  onReload,
  onOpen,
  onStop,
  onBack,
  onRetry,
  onConnect,
}: TerminalsScreenProps) {
  const isRunning = terminals?.some((t) => t.status === "running") ?? false;
  const now = useHostClock(isRunning ? 1000 : null);

  let body: ReactNode;
  if (cannotOpen) {
    body = (
      <PanelEmptyState
        icon={CircleArrowUp}
        title="No terminals to show"
        description={cannotOpen}
      />
    );
  } else if (cannotUse) {
    const [what, how] = splitReason(cannotUse);
    body = <PanelEmptyState icon={Lock} title={what} description={how ?? ""} />;
  } else if (shells?.length || terminals?.length) {
    const own = shells && shells.length > 0 && (
      <PhoneSection title="Yours">
        <PhoneRows
          label="Yours"
          onActivate={onOpenShell}
          rows={shells.map(({ id, title, isBusy }) => ({
            id,
            label: isBusy ? `${title}, Running` : title,
            title,
            startContent: (
              <Icon
                icon={SquareTerminal}
                size="lg"
                color={isBusy ? "warning" : "secondary"}
              />
            ),
            buttons: [
              {
                label: "Close terminal",
                icon: X,
                onClick: () => onCloseShell(id),
              },
            ],
          }))}
        />
      </PhoneSection>
    );
    const agents = terminals && terminals.length > 0 && (
      <PhoneSection title="Started by the agent">
        <PhoneRows
          label="Started by the agent"
          onActivate={onOpen}
          rows={terminals.map((terminal) => {
            const { tone, label } = bgTerminalState(terminal);
            const name = terminal.title ?? terminal.command;
            const running = terminal.status === "running";
            return {
              id: terminal.id,
              label: `${name}, ${label}`,
              title: name,
              startContent: (
                <Icon
                  icon={SquareTerminal}
                  size="lg"
                  color={tone === "neutral" ? "secondary" : tone}
                />
              ),
              value: running
                ? formatDuration(now / 1000 - terminal.startedAt)
                : undefined,
              buttons: running
                ? [
                    {
                      label: "Stop terminal",
                      icon: Square,
                      onClick: () => onStop(terminal.id),
                    },
                  ]
                : undefined,
              hasChevron: !running,
            };
          })}
        />
      </PhoneSection>
    );
    body = (
      <>
        {own}
        {agents}
      </>
    );
  } else if (terminals && shells) {
    body = (
      <PanelEmptyState
        icon={SquareTerminal}
        title="No terminals"
        description="Commands the agent leaves running, such as a dev server, show up here."
      />
    );
  } else if (error) {
    body = (
      <PanelErrorState
        title="Couldn't load the terminals"
        error={error}
        onRetry={onReload}
      />
    );
  } else if (connection.phase !== "offline") {
    body = <PanelSkeletonRows />;
  }

  return (
    <MobileScreen
      title="Terminals"
      subtitle={subtitle}
      onBack={onBack}
      padding={0}
      end={
        !cannotOpen &&
        !cannotUse &&
        onNew && (
          <IconButton
            variant="ghost"
            size="lg"
            label="New terminal"
            icon={<Icon icon={Plus} size="lg" />}
            onClick={onNew}
          />
        )
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {(terminals || (shells && shells.length > 0)) && error && (
        <Banner
          status="warning"
          container="section"
          collapsible={false}
          title={
            terminals
              ? "This may be out of date"
              : "Couldn't load the terminals"
          }
          description={error}
        />
      )}
      {body}
    </MobileScreen>
  );
}
