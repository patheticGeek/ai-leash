import { parseHostAddress } from "@ai-leash/core/remote";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import * as stylex from "@stylexjs/stylex";
import { Laptop } from "lucide-react";
import { useRef, useState } from "react";
import { PanelRows } from "../panels/PanelRows";
import { Logo } from "../primitives";

const styles = stylex.create({
  screen: { minHeight: "100%" },
  form: { width: "100%" },
});

/** A computer announcing itself on the network. */
export interface FoundComputer {
  name: string;
  // `host:port`.
  address: string;
}

export interface ConnectScreenProps {
  found: readonly FoundComputer[];
  // Set while Android doesn't let the app look around the network.
  onAllowSearch?: () => void;
  // What it last connected to.
  initialAddress?: string;
  // Why the computer refused the last try.
  error?: string;
  onConnect: (address: string, pairingCode: string | undefined) => void;
  onTryDemo: () => void;
}

// The phone's first screen, until it has a computer to connect to.
export function ConnectScreen({
  found,
  onAllowSearch,
  initialAddress = "",
  error,
  onConnect,
  onTryDemo,
}: ConnectScreenProps) {
  const [address, setAddress] = useState(initialAddress);
  const [pairingCode, setPairingCode] = useState("");
  const [addressError, setAddressError] = useState<string>();
  const codeField = useRef<HTMLInputElement>(null);

  function changeAddress(value: string) {
    setAddress(value);
    setAddressError(undefined);
  }

  function connect() {
    const parsed = parseHostAddress(address);
    if (parsed.ok) onConnect(parsed.address, pairingCode.trim() || undefined);
    else setAddressError(parsed.error);
  }

  return (
    <Center role="main" padding={6} xstyle={styles.screen}>
      <VStack gap={6} maxWidth={400} xstyle={styles.form}>
        <VStack gap={3} align="center">
          <Logo size="lg" />
          <Text color="secondary" justify="center">
            Connect to AI Leash on your computer, over the same network or
            Tailscale.
          </Text>
        </VStack>
        {error && <Banner status="error" title={error} />}
        <VStack gap={1}>
          <Text type="label">Found on your network</Text>
          {found.length > 0 ? (
            <PanelRows
              label="Found on your network"
              isInset={false}
              rows={found.map(({ name, address }) => ({
                id: name,
                label: name,
                description: address,
                startContent: <Icon icon={Laptop} color="secondary" />,
              }))}
              selectedId={found.find((f) => f.address === address)?.name}
              onActivate={(name) => {
                const computer = found.find((f) => f.name === name);
                if (!computer) return;
                changeAddress(computer.address);
                codeField.current?.focus();
              }}
            />
          ) : (
            <Text type="supporting" color="secondary">
              {onAllowSearch
                ? "Android has to allow looking for your computer on the local network."
                : "Looking for computers. Yours shows up once “Let phones find this computer” is on, in its Settings > Connectivity."}
            </Text>
          )}
          {onAllowSearch && (
            <Button variant="secondary" label="Allow" onClick={onAllowSearch} />
          )}
        </VStack>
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
            onChange={changeAddress}
            onEnter={connect}
          />
          <TextInput
            ref={codeField}
            label="Pairing code"
            isOptional
            size="lg"
            width="100%"
            description="Your computer shows it in Settings > Connectivity. Needed the first time only."
            inputMode="numeric"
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
