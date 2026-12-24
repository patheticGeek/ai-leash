import type {
  PairedPhone,
  RemoteStatus,
  SendToPhones,
} from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import {
  CircleAlert,
  CircleCheck,
  Gauge,
  Laptop,
  MessageCircleQuestionMark,
  Radar,
  Smartphone,
  Wifi,
} from "lucide-react";
import { useState } from "react";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";

export interface ConnectivitySettingsProps {
  status: RemoteStatus;
  /** What the last change ran into. */
  error?: string;
  onEnabledChange: (enabled: boolean) => void;
  onDiscoverableChange: (discoverable: boolean) => void;
  /** An empty name goes back to `status.defaultName`. */
  onDeviceNameChange: (deviceName: string) => void;
  onSendChange: (send: Partial<SendToPhones>) => void;
  onAnswerRequest: (requestId: string, isAllowed: boolean) => void;
  /** Asked about first when it's `read_write`. */
  onAccessChange: (phoneId: string, access: PairedPhone["access"]) => void;
  onRemove: (phoneId: string) => void;
}

const ACCESS_OPTIONS = [
  { value: "read", label: "Read" },
  { value: "read_write", label: "Read & write" },
];

/** Fits "Read & write". */
const ACCESS_WIDTH = 132;

const SEND_TO_PHONES = [
  {
    key: "sendFinished",
    title: "Thread finished",
    icon: CircleCheck,
    description: "An agent finished its turn.",
  },
  {
    key: "sendFailed",
    title: "Thread failed",
    icon: CircleAlert,
    description: "A turn ended in an error, with a line of what went wrong.",
  },
  {
    key: "sendUsageLimit",
    title: "Usage limit reached",
    icon: Gauge,
    description: "A thread ran into its agent's limit, and when that resets.",
  },
  {
    key: "sendPrompts",
    title: "Questions and permission requests",
    icon: MessageCircleQuestionMark,
    description:
      "To answer them from the phone. Off: it only lists the thread as waiting.",
  },
] as const;

// Settings > Connectivity: the devices that may reach this computer.
export function ConnectivitySettings({
  status,
  error,
  onEnabledChange,
  onDiscoverableChange,
  onDeviceNameChange,
  onSendChange,
  onAnswerRequest,
  onAccessChange,
  onRemove,
}: ConnectivitySettingsProps) {
  // Saved when the field loses focus: each save announces the name anew.
  const [draft, setDraft] = useState<string | null>(null);
  const [removing, setRemoving] = useState<PairedPhone | null>(null);
  const [trusting, setTrusting] = useState<PairedPhone | null>(null);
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
          description={`Shown to devices that find or pair with this computer. Left empty, it's “${status.defaultName}”.`}
          control={
            <TextInput
              label="Device name"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={draft ?? status.deviceName}
              placeholder={status.defaultName}
              hasSpellCheck={false}
              autoComplete="off"
              onChange={setDraft}
              onBlur={saveName}
              onEnter={saveName}
            />
          }
        />
        <SettingsRow
          title="Allow connections from other devices"
          icon={Wifi}
          description={
            <>
              Paired devices can connect and new ones can ask to pair.
              {status.enabled && ` ${listeningText(status)}`}
            </>
          }
          control={
            <Switch
              label="Allow connections from other devices"
              isLabelHidden
              value={status.enabled}
              onChange={onEnabledChange}
            />
          }
        />
        <SettingsRow
          title="Let other devices find this computer"
          icon={Radar}
          isDisabled={!status.enabled}
          description={
            <>
              Announces it on the local network. Off: phones need the address
              typed in.
              <Text type="supporting" color="secondary" display="block">
                Turns off by itself once a device connects.
              </Text>
            </>
          }
          control={
            <Switch
              label="Let other devices find this computer"
              isLabelHidden
              isDisabled={!status.enabled}
              value={status.discoverable}
              onChange={onDiscoverableChange}
            />
          }
        />
      </SettingsCard>
      {/* Always there, so a request that comes in is read out. */}
      <VStack role="status">
        {status.requests.length > 0 && (
          <SettingsCard title="Requests">
            {status.requests.map((request) => (
              <SettingsRow
                key={request.id}
                title={request.name}
                icon={Smartphone}
                description={`Wants to connect from ${request.address}`}
                control={
                  <HStack gap={2}>
                    <Button
                      variant="secondary"
                      size="sm"
                      label={`Deny ${request.name}`}
                      onClick={() => onAnswerRequest(request.id, false)}
                    >
                      Deny
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      label={`Allow ${request.name}`}
                      onClick={() => onAnswerRequest(request.id, true)}
                    >
                      Allow
                    </Button>
                  </HStack>
                }
              />
            ))}
          </SettingsCard>
        )}
      </VStack>
      <SettingsCard title="Paired devices">
        {status.phones.length === 0 ? (
          <VStack padding={4}>
            <Text type="supporting" color="secondary">
              None yet. Pick this computer in the phone app, or enter its
              address there.
            </Text>
          </VStack>
        ) : (
          status.phones.map((phone) => (
            <SettingsRow
              key={phone.id}
              title={phone.name}
              icon={Smartphone}
              description={
                <>
                  {phone.isConnected ? (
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
                  )}
                  {" · Paired "}
                  <Timestamp value={phone.pairedAt} format="date" />
                </>
              }
              control={
                <HStack gap={2} align="center">
                  <Selector
                    label={`Access for ${phone.name}`}
                    isLabelHidden
                    size="sm"
                    width={ACCESS_WIDTH}
                    options={ACCESS_OPTIONS}
                    value={phone.access}
                    onChange={(access) => {
                      if (access === phone.access) return;
                      if (access === "read_write") setTrusting(phone);
                      else onAccessChange(phone.id, "read");
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    label={`Remove ${phone.name}`}
                    onClick={() => setRemoving(phone)}
                  >
                    Remove
                  </Button>
                </HStack>
              }
            />
          ))
        )}
      </SettingsCard>
      {status.enabled && (
        <SettingsCard title="Send to phones">
          {SEND_TO_PHONES.map(({ key, title, icon, description }) => (
            <SettingsRow
              key={key}
              title={title}
              icon={icon}
              description={description}
              control={
                <Switch
                  label={title}
                  isLabelHidden
                  value={status[key]}
                  onChange={(isOn) => onSendChange({ [key]: isOn })}
                />
              }
            />
          ))}
        </SettingsCard>
      )}
      <AlertDialog
        isOpen={trusting !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setTrusting(null);
        }}
        title={`Give “${trusting?.name ?? ""}” read & write access?`}
        description="It can send messages, start agents and tasks, and run terminals and commands on this computer. Anyone holding the phone can too."
        actionLabel="Give access"
        actionVariant="primary"
        onAction={() => {
          if (trusting) onAccessChange(trusting.id, "read_write");
          setTrusting(null);
        }}
      />
      <AlertDialog
        isOpen={removing !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRemoving(null);
        }}
        title={`Remove “${removing?.name ?? ""}”?`}
        description="It's disconnected, and has to ask again to connect."
        actionLabel="Remove"
        onAction={() => {
          if (removing) onRemove(removing.id);
          setRemoving(null);
        }}
      />
    </VStack>
  );
}

function listeningText({ lanAddress, tailscaleAddress }: RemoteStatus) {
  if (lanAddress) {
    return `Listening on ${lanAddress}${
      tailscaleAddress ? " · also reachable over Tailscale" : ""
    }`;
  }
  return tailscaleAddress
    ? `Listening on ${tailscaleAddress} (Tailscale)`
    : "This computer isn't on a network.";
}
