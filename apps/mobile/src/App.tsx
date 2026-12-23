import { promptThreadId } from "@ai-leash/core/remote";
import {
  ConnectScreen,
  type MobileConnection,
  MobileSettingsScreen,
  PairingScreen,
  TakeoverScreen,
  ThreadsScreen,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { DemoEvent, HostLink, LinkState } from "./link/hostLink";
import { goBack, openSettings, useScreen } from "./useScreen";

/** Time to lock the phone or open another app before the demo acts. */
const DEMO_DELAY_SECONDS = 8;

export function App({
  link,
  role,
}: {
  link: HostLink;
  // Which activity this page is in.
  role: "main" | "takeover";
}) {
  const state = useSyncExternalStore(link.subscribe, link.getState);
  const screen = useScreen();
  if (!state) return null;
  if (role === "takeover" || screen === "takeover") {
    return <Takeover link={link} state={state} />;
  }
  if (state.phase === "pairing") {
    return (
      <PairingScreen
        computer={state.host?.name ?? state.address ?? "your computer"}
        isAsked={state.host !== null}
        onCancel={link.disconnect}
      />
    );
  }
  if (!state.hasTarget || state.phase === "refused") {
    return <Connect link={link} state={state} />;
  }
  if (screen === "settings") return <Settings link={link} state={state} />;
  return <Threads link={link} state={state} />;
}

interface ScreenProps {
  link: HostLink;
  state: LinkState;
}

function connectionOf(state: LinkState): MobileConnection {
  return {
    phase:
      state.phase === "connected" || state.phase === "retrying"
        ? state.phase
        : "connecting",
    hostName:
      state.host?.name ??
      (state.isDemo ? "Demo" : (state.address ?? "your computer")),
    detail: state.detail ?? undefined,
  };
}

function Connect({ link, state }: ScreenProps) {
  const canSearch = state.access.localNetwork;
  const [hasAsked, setHasAsked] = useState(false);

  // Only while this screen is looked at: a search keeps the radio busy.
  useEffect(() => {
    if (!canSearch) return;
    const follow = () => {
      if (document.hidden) link.stopDiscovery();
      else link.startDiscovery();
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      document.removeEventListener("visibilitychange", follow);
      link.stopDiscovery();
    };
  }, [canSearch, link]);

  return (
    <ConnectScreen
      found={state.found}
      // Android asks once or twice, then only its settings can change it.
      onAllowSearch={
        canSearch
          ? undefined
          : async () => {
              if (hasAsked) await link.openSystemSetting("localNetwork");
              else await link.requestAccess();
              setHasAsked(true);
            }
      }
      initialAddress={state.address ?? undefined}
      error={
        state.phase === "refused"
          ? (state.detail ?? "The computer refused the connection")
          : undefined
      }
      onConnect={async (address) => {
        await link.requestAccess();
        await link.connect(address);
      }}
      onTryDemo={async () => {
        await link.requestAccess();
        await link.connectDemo();
      }}
    />
  );
}

function Threads({ link, state }: ScreenProps) {
  const showToast = useToast();
  return (
    <ThreadsScreen
      connection={connectionOf(state)}
      threads={state.threads}
      prompts={state.prompts}
      onOpenThread={(id) => {
        if (state.prompts.some((p) => promptThreadId(p) === id)) {
          link.openTakeover();
          return;
        }
        const isWaiting = state.threads.some(
          (t) => t.id === id && t.waitingFor,
        );
        showToast({
          body: isWaiting
            ? "Answer this on your computer. Its settings keep questions and permission requests off phones."
            : "Threads can't be read on the phone yet.",
        });
      }}
      onOpenSettings={openSettings}
      onRetry={link.retryNow}
    />
  );
}

function Settings({ link, state }: ScreenProps) {
  return (
    <MobileSettingsScreen
      connection={connectionOf(state)}
      isTakeoverOn={state.isTakeoverOn}
      onTakeoverChange={link.setTakeover}
      access={state.access}
      onAllow={link.openSystemSetting}
      onDisconnect={() => {
        goBack();
        link.disconnect();
      }}
      onBack={goBack}
      onDemoEvent={
        state.isDemo
          ? (event: DemoEvent) =>
              link.runDemoEvent(event, DEMO_DELAY_SECONDS * 1000)
          : undefined
      }
      demoDelaySeconds={DEMO_DELAY_SECONDS}
    />
  );
}

function Takeover({ link, state }: ScreenProps) {
  const showToast = useToast();
  // Everything was answered, here or on the computer.
  const isDone = state.prompts.length === 0;
  useEffect(() => {
    if (isDone) link.closeTakeover();
  }, [isDone, link]);

  const send: HostLink["send"] = (message) =>
    link.send(message).catch(() => {
      showToast({
        type: "error",
        body: "Not connected, so your answer wasn't sent.",
      });
    });

  return (
    <TakeoverScreen
      connection={connectionOf(state)}
      threads={state.threads}
      prompts={state.prompts}
      onAnswerPermission={(requestId, approved) =>
        send({ type: "answer_permission", requestId, approved })
      }
      onAnswerQuestion={(requestId, answer) =>
        send({ type: "answer_elicitation", requestId, answer })
      }
      onDismiss={link.closeTakeover}
    />
  );
}
