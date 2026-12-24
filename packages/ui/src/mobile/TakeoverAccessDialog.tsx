import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import type { MobileAccess } from "./MobileSettingsScreen";
import { missingForTakeover, type TakeoverAccess } from "./takeoverAccess";

export interface TakeoverAccessDialogProps {
  // The user turned the distraction killer on, which waits for this.
  isOpen: boolean;
  access: MobileAccess;
  // Opens the system's page for it.
  onAllow: (key: TakeoverAccess) => void;
  onCancel: () => void;
}

// What Android calls it on its page.
const PAGE: Record<TakeoverAccess, string> = {
  lockScreen: "full-screen notifications",
  overOtherApps: "display over other apps",
};

// What Android has to allow before the distraction killer can go on, one page
// after another. It stays open in between, and closes once all is allowed.
export function TakeoverAccessDialog({
  isOpen,
  access,
  onAllow,
  onCancel,
}: TakeoverAccessDialogProps) {
  const [next, later] = missingForTakeover(access);
  return (
    <AlertDialog
      isOpen={isOpen && next !== undefined}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="Full-screen permission needed"
      description={
        next === undefined
          ? ""
          : `The distraction killer needs it to take over the screen when an agent needs you. On the page that opens, allow AI Leash: ${PAGE[next]}.${
              later ? ` After that there's one more: ${PAGE[later]}.` : ""
            }`
      }
      actionLabel="Allow"
      actionVariant="primary"
      onAction={() => {
        if (next) onAllow(next);
      }}
    />
  );
}
