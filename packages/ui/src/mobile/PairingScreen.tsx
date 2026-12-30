import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { Spinner } from "@astryxdesign/core/Spinner";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";

const styles = stylex.create({
  screen: { minHeight: "100%" },
});

export interface PairingScreenProps {
  // Its name, or its address until it has answered.
  computer: string;
  // The computer has the request: it's up to its user now.
  isAsked: boolean;
  onCancel: () => void;
}

// Between picking a computer and its user letting the phone in.
export function PairingScreen({
  computer,
  isAsked,
  onCancel,
}: PairingScreenProps) {
  return (
    <Center role="main" padding={6} xstyle={styles.screen}>
      <VStack gap={6} maxWidth={400} width="100%" align="center">
        <Spinner size="lg" aria-hidden="true" />
        <VStack gap={2} align="center" role="status">
          <Text type="large" justify="center">
            {isAsked
              ? `Waiting for ${computer} to accept…`
              : `Connecting to ${computer}…`}
          </Text>
          {isAsked && (
            <Text color="secondary" justify="center">
              Allow this phone on your computer, in Settings &gt; Connectivity.
            </Text>
          )}
        </VStack>
        <Button
          variant="secondary"
          size="lg"
          width="100%"
          label="Cancel"
          onClick={onCancel}
        />
      </VStack>
    </Center>
  );
}
