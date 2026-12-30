import { Banner } from "@astryxdesign/core/Banner";

// What went wrong, over the message box it's about.
export function ErrorBanner({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  return (
    <Banner
      status="error"
      collapsible={false}
      isDismissable
      dismissLabel="Dismiss"
      onDismiss={onDismiss}
      title="Error"
      description={message}
    />
  );
}
