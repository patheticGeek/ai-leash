import { formatClockTime, formatDateTime } from "@ai-leash/core/text";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import type { MobileConnection } from "./computers";

// Under a screen's bar while what it shows can't change: why there's no
// connection to the computer, and what to do about it. One of the apps being too
// old isn't told here: that has the whole screen (`ComputerUpdateBlock`).
export function ConnectionBanner({
  connection,
  keptAt,
  onRetry,
  onConnect,
}: {
  connection: MobileConnection;
  // What's shown is as it was then (epoch ms): said in place of why there's no
  // connection.
  keptAt?: number;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}) {
  const { phase, hostName, detail } = connection;
  const why =
    keptAt === undefined ? detail : `Offline · last updated ${when(keptAt)}`;
  switch (phase) {
    case "retrying":
      return (
        <Banner
          status="error"
          container="section"
          title={`Can't reach ${hostName}`}
          description={why}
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
          title={`Not connected to ${hostName}`}
          description={why}
          endContent={
            <Button
              variant="secondary"
              size="sm"
              label="Connect"
              onClick={onConnect}
            />
          }
        />
      );
    default:
      return null;
  }
}

// The time alone says which day only if it's today.
function when(ms: number): string {
  const isToday = new Date(ms).toDateString() === new Date().toDateString();
  return isToday ? formatClockTime(ms) : formatDateTime(ms);
}
