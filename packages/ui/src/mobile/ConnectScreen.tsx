import { parseHostAddress } from "@ai-leash/core/remote";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { Logo } from "../primitives";

const styles = stylex.create({
  screen: { minHeight: "100%" },
  form: { width: "100%" },
});

export interface ConnectScreenProps {
  // What it last connected to.
  initialAddress?: string;
  // Why the computer refused the last try.
  error?: string;
  onConnect: (address: string, pairingCode: string | undefined) => void;
  onTryDemo: () => void;
}

// The phone's first screen, until it has a computer to connect to.
export function ConnectScreen({
  initialAddress = "",
  error,
  onConnect,
  onTryDemo,
}: ConnectScreenProps) {
  const [address, setAddress] = useState(initialAddress);
  const [pairingCode, setPairingCode] = useState("");
  const [addressError, setAddressError] = useState<string>();

  function connect() {
    const parsed = parseHostAddress(address);
    if (parsed.ok) onConnect(parsed.address, pairingCode.trim() || undefined);
    else setAddressError(parsed.error);
  }

  return (
    <Center role="main" padding={6} xstyle={styles.screen}>
      <VStack gap={6} maxWidth={400} xstyle={styles.form}>
        <VStack gap={3}>
          <Logo size="lg" />
          <Text color="secondary">
            Connect to AI Leash on your computer, over the same network or
            Tailscale.
          </Text>
        </VStack>
        {error && <Banner status="error" title={error} />}
        <VStack gap={4}>
          <TextInput
            label="Address"
            size="lg"
            width="100%"
            placeholder="192.168.1.20:4000"
            inputMode="url"
            autoCapitalize="none"
            enterKeyHint="next"
            value={address}
            status={
              addressError
                ? { type: "error", message: addressError }
                : undefined
            }
            onChange={(value) => {
              setAddress(value);
              setAddressError(undefined);
            }}
            onEnter={connect}
          />
          <TextInput
            label="Pairing code"
            isOptional
            size="lg"
            width="100%"
            description="Needed the first time only."
            autoCapitalize="none"
            autoComplete="one-time-code"
            enterKeyHint="go"
            value={pairingCode}
            onChange={setPairingCode}
            onEnter={connect}
          />
        </VStack>
        <VStack gap={2}>
          <Button
            variant="primary"
            size="lg"
            label="Connect"
            onClick={connect}
          />
          <Button
            variant="ghost"
            size="lg"
            label="Try the demo"
            onClick={onTryDemo}
          />
        </VStack>
      </VStack>
    </Center>
  );
}
