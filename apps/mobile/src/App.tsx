import {
  type AnswerablePrompt,
  isAnswerable,
  promptThreadId,
  waitingCount,
} from "@ai-leash/core/remote";
import {
  ConnectScreen,
  type MobileComputer,
  type MobileConnection,
  MobileSettingsScreen,
  PairingScreen,
  type PreviewedUpdate,
  TakeoverAccessDialog,
  TakeoverScreen,
  ThreadsScreen,
  UpdateReminderDialog,
  UpdateRequiredScreen,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useState, useSyncExternalStore } from "react";
import type {
  ComputerLink,
  DemoEvent,
  HostLink,
  LinkState,
} from "./link/hostLink";
import { useAppUpdate } from "./useAppUpdate";
import { goBack, openScreen, replaceScreen, useScreen } from "./useScreen";
import { useThreadsView } from "./useThreadsView";

/** Time to lock the phone or open another app before the demo acts. */
const DEMO_DELAY_SECONDS = 8;

type AppUpdate = ReturnType<typeof useAppUpdate>;

export function App({
  link,
  role,
  version,
  isDevBuild,
}: {
  link: HostLink;
  // Which activity this page is in.
  role: "main" | "takeover";
  // The app's own.
  version: string;
  // Built from source: never asked to update.
  isDevBuild: boolean;
}) {
  const state = useSyncExternalStore(link.subscribe, link.getState);
  const screen = useScreen();
  const update = useAppUpdate({
    version,
    isDevBuild,
    canCheck: role === "main",
  });
  // Put off until the app opens again.
  const [isReminderPutOff, setIsReminderPutOff] = useState(false);
  if (!state) return null;
  const isTakeover = role === "takeover" || screen === "takeover";
  const { notice } = update;

  if (notice?.level === "required") {
    return (
      <UpdateRequiredScreen
        version={version}
        notice={notice}
        onUpdate={update.download}
        onClose={
          update.isPreview
            ? update.endPreview
            : isTakeover
              ? link.closeTakeover
              : undefined
        }
        closeLabel={update.isPreview ? "End preview" : "Close"}
      />
    );
  }
  if (isTakeover) {
    return <Takeover link={link} state={state} />;
  }
  return (
    <>
      <Main
        link={link}
        state={state}
        screen={screen}
        version={version}
        isDevBuild={isDevBuild}
        update={update}
        onPreviewUpdate={(level) => {
          setIsReminderPutOff(false);
          update.showPreview(level);
        }}
      />
      {notice && (
        <UpdateReminderDialog
          isOpen={notice.level === "reminder" && !isReminderPutOff}
          notice={notice}
          now={update.now}
          onUpdate={update.download}
          onLater={() => {
            setIsReminderPutOff(true);
            if (update.isPreview) update.endPreview();
          }}
        />
      )}
      {/* On whichever screen: the notification's button asks too. */}
      <TakeoverAccessDialog
        isOpen={state.isTakeoverAsked}
        access={state.access}
        onAllow={link.openSystemSetting}
        onCancel={link.cancelTakeoverAsk}
      />
    </>
  );
}

interface UpdateProps {
  version: string;
  isDevBuild: boolean;
  update: AppUpdate;
  onPreviewUpdate: (level: PreviewedUpdate) => void;
}

function Main({
  link,
  state,
  screen,
  ...updateProps
}: ScreenProps & { screen: ReturnType<typeof useScreen> } & UpdateProps) {
  const current = state.computers.find((c) => c.id === state.currentId);
  if (!current || screen === "connect") {
    return (
      <AddComputer
        link={link}
        state={state}
        isAnother={current !== undefined}
      />
    );
  }
  if (screen === "settings") {
    return (
      <Settings link={link} state={state} current={current} {...updateProps} />
    );
  }
  return (
    <Threads
      link={link}
      state={state}
      current={current}
      isComputersOpen={screen === "computers"}
      update={updateProps.update}
      isDevBuild={updateProps.isDevBuild}
    />
  );
}

interface ScreenProps {
  link: HostLink;
  state: LinkState;
}

const PHASE = {
  off: "offline",
  connecting: "connecting",
  pairing: "pairing",
  connected: "connected",
  retrying: "retrying",
  refused: "offline",
} as const;

function connectionOf(computer: ComputerLink): MobileConnection {
  return {
    phase: PHASE[computer.phase],
    hostName: computer.name,
    detail: computer.detail ?? undefined,
    outdated: computer.outdated ?? undefined,
  };
}

const computerOf = (computer: ComputerLink): MobileComputer => ({
  id: computer.id,
  connection: connectionOf(computer),
  waiting: waitingCount(computer),
  isTakeoverOn: computer.isTakeoverOn,
});

// Picking a computer, then waiting for its user to accept.
function AddComputer({
  link,
  state,
  isAnother,
}: ScreenProps & { isAnother: boolean }) {
  const { adding, computers } = state;
  const [isAdded, setIsAdded] = useState<(c: ComputerLink) => boolean>();
  const isDone = isAdded !== undefined && computers.some(isAdded);

  // The first computer needs no way back: there was only this screen.
  useEffect(() => {
    if (isDone && isAnother && window.location.hash === "#connect") goBack();
  }, [isDone, isAnother]);

  // Leaving gives up.
  useEffect(() => () => void link.cancelAdding(), [link]);

  if (adding && adding.phase !== "refused") {
    return (
      <PairingScreen
        computer={adding.name}
        isAsked={adding.phase === "pairing"}
        onCancel={() => {
          setIsAdded(undefined);
          link.cancelAdding();
        }}
      />
    );
  }
  return (
    <Connect
      link={link}
      state={state}
      onConnect={async (address) => {
        await link.requestAccess();
        await link.connect(address);
        setIsAdded(() => (c: ComputerLink) => c.address === address);
      }}
      onTryDemo={
        computers.some((c) => c.isDemo)
          ? undefined
          : async () => {
              await link.requestAccess();
              await link.connectDemo();
              setIsAdded(() => (c: ComputerLink) => c.isDemo);
            }
      }
      onBack={isAnother ? goBack : undefined}
    />
  );
}

/** The computers on the network that the phone doesn't have yet. By their id:
 * a name can be another's, and an address changes. */
function newComputers({ found, computers }: LinkState) {
  const known = new Set(computers.map((c) => c.hostId));
  return found.filter((f) => f.hostId === null || !known.has(f.hostId));
}

function Connect({
  link,
  state,
  ...actions
}: ScreenProps & {
  onConnect: (address: string) => void;
  onTryDemo?: () => void;
  onBack?: () => void;
}) {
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
      found={newComputers(state)}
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
      initialAddress={state.adding?.address}
      error={
        state.adding
          ? (state.adding.detail ?? "The computer refused the connection")
          : undefined
      }
      {...actions}
    />
  );
}

/** Why tapping a thread shows nothing. */
function whyNotOpened(
  { threads }: ComputerLink,
  id: string,
  hasPrompt: boolean,
): string {
  const waitingFor = threads.find((t) => t.id === id)?.waitingFor;
  if (hasPrompt || waitingFor === "unknown") {
    return "Answer this on your computer. This app is too old to show it.";
  }
  return waitingFor
    ? "Answer this on your computer. Its settings keep questions and permission requests off phones."
    : "Threads can't be read on the phone yet.";
}

function Threads({
  link,
  state,
  current,
  isComputersOpen,
  update,
  isDevBuild,
}: ScreenProps & {
  current: ComputerLink;
  isComputersOpen: boolean;
  update: AppUpdate;
  isDevBuild: boolean;
}) {
  const showToast = useToast();
  const listView = useThreadsView();
  return (
    <ThreadsScreen
      {...listView}
      computers={state.computers.map(computerOf)}
      current={computerOf(current)}
      isComputersOpen={isComputersOpen}
      onComputersOpenChange={(isOpen) => {
        if (isOpen) openScreen("computers");
        else if (isComputersOpen) goBack();
      }}
      onSelectComputer={(id) => {
        link.showComputer(id);
        goBack();
      }}
      onAddComputer={() => replaceScreen("connect")}
      projects={current.projects}
      threads={current.threads}
      prompts={current.prompts}
      onOpenBoard={() =>
        showToast({ body: "Boards can't be opened on the phone yet." })
      }
      onOpenThread={(id) => {
        const prompts = current.prompts.filter((p) => promptThreadId(p) === id);
        if (prompts.some(isAnswerable)) link.openTakeover();
        else showToast({ body: whyNotOpened(current, id, prompts.length > 0) });
      }}
      onOpenSettings={() => openScreen("settings")}
      onRetry={link.retryNow}
      onConnect={() =>
        current.isDemo ? link.connectDemo() : link.connect(current.address)
      }
      update={
        update.notice?.level === "banner" || update.notice?.level === "reminder"
          ? update.notice
          : undefined
      }
      now={update.now}
      onUpdate={update.download}
      isDevBuild={isDevBuild}
    />
  );
}

function Settings({
  link,
  state,
  current,
  version,
  isDevBuild,
  update,
  onPreviewUpdate,
}: ScreenProps & { current: ComputerLink } & UpdateProps) {
  return (
    <MobileSettingsScreen
      computers={state.computers.map(computerOf)}
      currentId={current.id}
      isTakeoverPaused={state.isTakeoverPaused}
      onTakeoverPausedChange={link.setTakeoverPaused}
      onTakeoverChange={link.setTakeover}
      onRemove={(id) => {
        // Without a computer there are no settings to come back to.
        if (state.computers.length === 1) goBack();
        link.removeComputer(id);
      }}
      access={state.access}
      onAllow={link.openSystemSetting}
      onBack={goBack}
      version={version}
      newerVersion={
        update.isPreview ? undefined : update.notice?.newest.version
      }
      onDownloadLatest={update.download}
      isDevBuild={isDevBuild}
      onPreviewUpdate={isDevBuild ? onPreviewUpdate : undefined}
      onDemoEvent={
        state.computers.some((c) => c.isDemo)
          ? (event: DemoEvent) =>
              link.runDemoEvent(event, DEMO_DELAY_SECONDS * 1000)
          : undefined
      }
      demoDelaySeconds={DEMO_DELAY_SECONDS}
    />
  );
}

interface Waiting {
  computer: ComputerLink;
  prompt: AnswerablePrompt;
}

/** What the takeover goes through, of what this app can show: the current computer's prompts, which is
 * the one it was opened for, then those of others that take over. */
function waitingPrompts({
  computers,
  currentId,
  isTakeoverPaused,
}: LinkState): Waiting[] {
  const isCurrent = (c: ComputerLink) => c.id === currentId;
  return [
    ...computers.filter(isCurrent),
    ...computers.filter(
      (c) => !isCurrent(c) && c.isTakeoverOn && !isTakeoverPaused,
    ),
  ].flatMap((computer) =>
    computer.prompts
      .filter(isAnswerable)
      .map((prompt) => ({ computer, prompt })),
  );
}

function Takeover({ link, state }: ScreenProps) {
  const showToast = useToast();
  const queue = waitingPrompts(state);
  // Another computer's prompt can come first in the queue at any time, but
  // never takes the place of the one under the user's finger.
  const [shownId, setShownId] = useState<string>();
  const shown =
    queue.find(({ prompt }) => prompt.request.id === shownId) ?? queue.at(0);
  if (shown && shown.prompt.request.id !== shownId) {
    setShownId(shown.prompt.request.id);
  }

  // Everything was answered, here or on the computers.
  const isDone = shown === undefined;
  useEffect(() => {
    if (isDone) link.closeTakeover();
  }, [isDone, link]);

  if (!shown) return null;
  const { computer } = shown;
  const send = (message: Parameters<HostLink["send"]>[1]) =>
    link.send(computer.id, message).catch(() => {
      showToast({
        type: "error",
        body: `Not connected to ${computer.name}, so your answer wasn't sent.`,
      });
    });

  return (
    <TakeoverScreen
      connection={connectionOf(computer)}
      threads={computer.threads}
      prompts={[shown, ...queue.filter((w) => w !== shown)].map(
        ({ prompt }) => prompt,
      )}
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
