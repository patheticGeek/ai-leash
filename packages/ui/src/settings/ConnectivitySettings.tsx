import type { PairedPhone, RemoteStatus } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { KeyRound, Laptop, Radar, Smartphone } from "lucide-react";
import { useState } from "react";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";

export interface ConnectivitySettingsProps {
  status: RemoteStatus;
  /** What the last change ran into. */
  error?: string;
  onEnabledChange: (enabled: boolean) => void;
  /** An empty name goes back to the hostname. */
  onDeviceNameChange: (deviceName: string) => void;
  onStartPairing: () => void;
  onCancelPairing: () => void;
  onRevoke: (phoneId: string) => void;
}

// Settings > Connectivity: the phones that may reach this computer.
export function ConnectivitySettings({
  status,
  error,
  onEnabledChange,
  onDeviceNameChange,
  onStartPairing,
  onCancelPairing,
  onRevoke,
}: ConnectivitySettingsProps) {
  // Saved when the field loses focus: each save announces the name anew.
  const [draft, setDraft] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<PairedPhone | null>(null);
  const isListening = status.lanAddress ?? status.tailscaleAddress;
  const problem = error ?? status.error;

  function saveName() {
    if (draft !== null && draft.trim() !== status.deviceName) {
      onDeviceNameChange(draft.trim());
    }
    setDraft(null);
  }

  return (
    <VStack gap={5}>
      {problem && <Banner status="error" title={problem} />}
      <SettingsCard title="This computer">
        <SettingsRow
          title="Device name"
          icon={Laptop}
          description="Shown to phones that find or pair with this computer. Defaults to its hostname."
          control={
            <TextInput
              label="Device name"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={draft ?? status.deviceName}
              placeholder={status.hostname}
              hasSpellCheck={false}
              autoComplete="off"
              onChange={setDraft}
              onBlur={saveName}
              onEnter={saveName}
            />
          }
        />
        <SettingsRow
          title="Let phones find this computer"
          icon={Radar}
          description={
            <>
              Announces this computer on the local network so the ai-leash phone
              app can list it.
              {status.enabled && isListening && <> {listeningText(status)}</>}
            </>
          }
          control={
            <Switch
              label="Let phones find this computer"
              isLabelHidden
              value={status.enabled}
              onChange={onEnabledChange}
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="Paired phones">
        <SettingsRow
          title="Pair a phone"
          icon={KeyRound}
          isDisabled={!isListening}
          description={pairingText(status)}
          control={
            status.pairingCode ? (
              <Button
                variant="ghost"
                size="sm"
                label="Cancel"
                onClick={onCancelPairing}
              />
            ) : (
              <Button
                variant="secondary"
                size="sm"
                label="Show code"
                isDisabled={!isListening}
                onClick={onStartPairing}
              />
            )
          }
          detail={
            status.pairingCode && (
              <Text type="display-3" hasTabularNumbers>
                {status.pairingCode}
              </Text>
            )
          }
        />
        {status.phones.length === 0 ? (
          <VStack padding={4}>
            <Text type="supporting" color="secondary">
              None yet
            </Text>
          </VStack>
        ) : (
          status.phones.map((phone) => (
            <SettingsRow
              key={phone.id}
              title={phone.name}
              icon={Smartphone}
              description={
                phone.isConnected ? (
                  "Connected"
                ) : (
                  <>
                    Last seen{" "}
                    <Timestamp
                      value={phone.lastSeenAt}
                      format="relative"
                      isLive
                    />
                  </>
                )
              }
              control={
                <Button
                  variant="ghost"
                  size="sm"
                  label={`Revoke ${phone.name}`}
                  onClick={() => setRevoking(phone)}
                >
                  Revoke
                </Button>
              }
            />
          ))
        )}
      </SettingsCard>
      <AlertDialog
        isOpen={revoking !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRevoking(null);
        }}
        title={`Revoke “${revoking?.name ?? ""}”?`}
        description="It's disconnected, and needs a new code to pair again."
        actionLabel="Revoke"
        onAction={() => {
          if (revoking) onRevoke(revoking.id);
          setRevoking(null);
        }}
      />
    </VStack>
  );
}

function listeningText({ lanAddress, tailscaleAddress }: RemoteStatus) {
  if (!lanAddress) return `Listening on ${tailscaleAddress} (Tailscale).`;
  return `Listening on ${lanAddress}${
    tailscaleAddress ? " · also reachable over Tailscale" : ""
  }`;
}

function pairingText(status: RemoteStatus) {
  const { lanAddress, tailscaleAddress, pairingCode, isPairingBlocked } =
    status;
  if (!lanAddress && !tailscaleAddress) {
    return "Turn on “Let phones find this computer” first.";
  }
  if (pairingCode) {
    const address = [
      lanAddress,
      tailscaleAddress && `${tailscaleAddress} over Tailscale`,
    ]
      .filter(Boolean)
      .join(", or ");
    return `In the phone app, pick this computer or enter its address (${address}), then enter this code. It works once, while it's shown here.`;
  }
  if (isPairingBlocked) {
    return "The code was entered wrong too many times, so it stopped working. Show a new one to try again.";
  }
  return "Shows a code to enter in the ai-leash phone app.";
}
