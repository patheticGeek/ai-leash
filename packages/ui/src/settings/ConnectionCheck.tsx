// The check the user starts on an agent's page: the desktop's settings and the
// phone's draw it as a row of their own.

import type { AgentCheck } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import type { IconType } from "@astryxdesign/core/Icon";
import { CircleAlert, CircleCheck, Radio } from "lucide-react";
import { type ReactNode, useState } from "react";

export interface ConnectionCheckParts {
  title: string;
  icon: IconType;
  // What the last check found.
  description?: string;
  control: ReactNode;
}

export function ConnectionCheck({
  onCheck,
  isDisabled = false,
  size = "sm",
  row,
}: {
  onCheck: () => Promise<AgentCheck>;
  // There's nothing to check yet, or no way to ask.
  isDisabled?: boolean;
  size?: "sm" | "lg";
  row: (parts: ConnectionCheckParts) => ReactNode;
}) {
  const [found, setFound] = useState<AgentCheck | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  async function check() {
    setIsChecking(true);
    setFound(null);
    try {
      setFound(await onCheck());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setFound({ message });
    }
    setIsChecking(false);
  }

  return row({
    title: "Connection",
    icon: found ? (found.isOk ? CircleCheck : CircleAlert) : Radio,
    description: found?.message,
    control: (
      <Button
        variant="secondary"
        size={size}
        label="Check"
        isLoading={isChecking}
        isDisabled={isDisabled}
        onClick={() => void check()}
      />
    ),
  });
}
