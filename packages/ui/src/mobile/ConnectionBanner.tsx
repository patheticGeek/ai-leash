import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import type { MobileConnection } from "./computers";

function offlineTitle({ hostName, outdated }: MobileConnection): string {
  switch (outdated) {
    case "phone":
      return "Update AI Leash on your phone";
    case "computer":
      return "Update AI Leash on your computer";
    default:
      return `Not connected to ${hostName}`;
  }
}

// Under a screen's bar while what it shows can't change: why there's no
// connection to the computer, and what to do about it.
export function ConnectionBanner({
  connection,
  onRetry,
  onConnect,
}: {
  connection: MobileConnection;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}) {
  const { phase, hostName, detail, outdated } = connection;
  switch (phase) {
    case "retrying":
      return (
        <Banner
          status="error"
          container="section"
          title={`Can't reach ${hostName}`}
          description={detail}
          endContent={
            <Button
              variant="secondary"
              size="sm"
              label="Retry now"
              onClick={onRetry}
            />
          }
        />
      );
    case "pairing":
      return (
        <Banner
          status="info"
          container="section"
          title={`Waiting for ${hostName} to accept`}
          description="Allow this phone on your computer, in Settings > Connectivity."
        />
      );
    case "offline":
      return (
        <Banner
          status="warning"
          container="section"
          title={offlineTitle(connection)}
          description={
            outdated
              ? `This version doesn't work with the one on ${outdated === "phone" ? hostName : "your phone"}.`
              : detail
          }
          endContent={
            <Button
              variant="secondary"
              size="sm"
              label={outdated ? "Try again" : "Connect"}
              onClick={onConnect}
            />
          }
        />
      );
    default:
      return null;
  }
}
