import { HStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { connectionLabel, type MobileConnection } from "./computers";

const DOTS = {
  connected: "success",
  connecting: "warning",
  pairing: "warning",
  retrying: "warning",
  offline: "neutral",
} as const;

/** What's beside it says it in words. */
export const ConnectionDot = ({
  connection,
}: {
  connection: MobileConnection;
}) => (
  <StatusDot
    variant={DOTS[connection.phase]}
    label={connectionLabel(connection)}
    aria-hidden
  />
);

// How the link to a computer is, under its name.
export function ConnectionState({
  connection,
}: {
  connection: MobileConnection;
}) {
  return (
    <HStack gap={2} align="center">
      <ConnectionDot connection={connection} />
      <Text type="supporting" color="secondary" maxLines={1}>
        {connectionLabel(connection)}
      </Text>
    </HStack>
  );
}
