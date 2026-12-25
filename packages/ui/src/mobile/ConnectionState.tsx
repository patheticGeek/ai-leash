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

// How the link to a computer is, under its name.
export function ConnectionState({
  connection,
}: {
  connection: MobileConnection;
}) {
  const label = connectionLabel(connection);
  return (
    <HStack gap={2} align="center">
      <StatusDot variant={DOTS[connection.phase]} label={label} aria-hidden />
      <Text type="supporting" color="secondary" maxLines={1}>
        {label}
      </Text>
    </HStack>
  );
}
