import { parseHostAddress } from "@ai-leash/core/remote";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Laptop } from "lucide-react";
import { useState } from "react";
import { Logo } from "../primitives";
import { MobileScreen } from "./MobileScreen";
import { PhoneNote, PhoneRows, PhoneSection } from "./PhoneRows";
import { SheetForm } from "./PhoneSheet";

const styles = stylex.create({
  screen: { minHeight: "100%" },
  form: { width: "100%" },
  head: { paddingInline: spacingVars["--spacing-4"] },
});

/** A computer announcing itself on the network. */
export interface FoundComputer {
  name: string;
  // `host:port`.
  address: string;
  // Which computer it is, whatever its name and address; null when it doesn't
  // say.
  hostId: string | null;
}

export interface ConnectScreenProps {
  // Less those the phone already has.
  found: readonly FoundComputer[];
  // Set while Android doesn't let the app look around the network.
  onAllowSearch?: () => void;
  // What it last connected to.
  initialAddress?: string;
  // Why the last try came to nothing.
  error?: string;
  // The computer's user has to accept, the first time.
  onConnect: (address: string) => void;
  // Left out once the demo is there.
  onTryDemo?: () => void;
  // Set when there's a computer already, and this adds another.
  onBack?: () => void;
}

// The phone's first screen, until it has a computer to connect to, and where
// it gets another.
export function ConnectScreen({
  found,
  onAllowSearch,
  initialAddress = "",
  error,
  onConnect,
  onTryDemo,
  onBack,
}: ConnectScreenProps) {
  const [address, setAddress] = useState(initialAddress);
  const [addressError, setAddressError] = useState<string>();

  function connect() {
    const parsed = parseHostAddress(address);
    if (parsed.ok) onConnect(parsed.address);
    else setAddressError(parsed.error);
  }

  const content = (
    <Center
      role={onBack ? undefined : "main"}
      paddingBlock={6}
      xstyle={styles.screen}
    >
      <VStack gap={6} maxWidth={400} xstyle={styles.form}>
        <VStack gap={3} align="center" xstyle={styles.head}>
          <Logo size="lg" />
          <Text color="secondary" justify="center">
            Connect to AI Leash on your computer, over the same network or
            Tailscale.
          </Text>
        </VStack>
        {error && (
          <SheetForm>
            <Banner status="error" title={error} />
          </SheetForm>
        )}
        <PhoneSection title="Found on your network">
          {found.length > 0 ? (
            <PhoneRows
              label="Found on your network"
              rows={found.map(({ name, address }) => ({
                id: name,
                label: name,
                description: address,
                icon: Laptop,
                hasChevron: true,
              }))}
              onActivate={(name) => {
                const computer = found.find((f) => f.name === name);
                if (computer) onConnect(computer.address);
              }}
            />
          ) : (
            <PhoneNote>
              {onAllowSearch
                ? "Android has to allow looking for your computer on the local network."
                : "Looking for computers. Yours shows up once “Let other devices find this computer” is on, in its Settings > Connectivity."}
            </PhoneNote>
          )}
          {onAllowSearch && (
            <SheetForm>
              <Button
                variant="secondary"
                size="lg"
                width="100%"
                label="Allow"
                onClick={onAllowSearch}
              />
            </SheetForm>
          )}
        </PhoneSection>
        <SheetForm>
          <TextInput
            label="Address"
            description="Your computer shows it in Settings > Connectivity."
            width="100%"
            placeholder="192.168.1.20:4000"
            inputMode="url"
            autoCapitalize="none"
            enterKeyHint="go"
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
          <VStack gap={2}>
            <Button
              variant="primary"
              size="lg"
              width="100%"
              label="Connect"
              onClick={connect}
            />
            {onTryDemo && (
              <Button
                variant="ghost"
                size="lg"
                width="100%"
                label="Try the demo"
                onClick={onTryDemo}
              />
            )}
          </VStack>
        </SheetForm>
      </VStack>
    </Center>
  );

  if (!onBack) return content;
  return (
    <MobileScreen title="Add a computer" onBack={onBack} padding={0}>
      {content}
    </MobileScreen>
  );
}
