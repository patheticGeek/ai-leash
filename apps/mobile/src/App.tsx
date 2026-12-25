import {
  type AnswerablePrompt,
  isAnswerable,
  waitingCount,
} from "@ai-leash/core/remote";
import {
  ComputerUpdateScreen,
  ConnectScreen,
  type MobileComputer,
  MobileSettingsScreen,
  PairingScreen,
  type ProjectActionSheet,
  TakeoverAccessDialog,
  TakeoverScreen,
  type ThreadActionSheet,
  ThreadsScreen,
  UpdateReminderDialog,
  UpdateRequiredScreen,
  VISIBLE_DONE,
} from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { knownAccess, takesPlanFeedback, whyNot } from "./access";
import { Board } from "./Board";
import { connectAgain, connectionOf, useSendAnswer } from "./connection";
import { Diff } from "./Diff";
import {
  changeDevicePreferences,
  useDevicePreferences,
} from "./devicePreferences";
import { File } from "./File";
import { Files } from "./Files";
import { Git } from "./Git";
import type { ThreadHost, ThreadHosts } from "./host/threadHosts";
import type {
  ComputerLink,
  DemoEvent,
  HostLink,
  LinkState,
} from "./link/hostLink";
import { NewTask } from "./NewTask";
import { NewThread } from "./NewThread";
import { prepareNewThread } from "./newThreadSettings";
import { Task } from "./Task";
import { Thread } from "./Thread";
import { useAnswer } from "./useAnswer";
import { useAppUpdate } from "./useAppUpdate";
import { useDoneThreads } from "./useDoneThreads";
import { rememberMessageBox, useMentionThread } from "./useMentionThread";
import { useProjectActions } from "./useProjectActions";
import { useProjectIcons } from "./useProjectIcons";
import { useHomeLimits, useLimitAgents, useQuotas } from "./useQuotas";
import {
  closeThreadActions,
  goBack,
  goBackFrom,
  openScreen,
  type ProjectMenuRef,
  replaceScreen,
  replaceUnderSheet,
  type SettingsScreenRef,
  sheetDepth,
  type ThreadMenuRef,
  useScreen,
  useSheet,
  whereIsIt,
} from "./useScreen";
import { useThreadActions } from "./useThreadActions";
import { useThreadsView } from "./useThreadsView";

/** Time to lock the phone or open another app before the demo acts. */
const DEMO_DELAY_SECONDS = 8;

type AppUpdate = ReturnType<typeof useAppUpdate>;

export function App({
  link,
  hosts,
  role,
  version,
  commit,
  appId,
  isDevBuild,
}: {
  link: HostLink;
  // The threads of `link`'s computers.
  hosts: ThreadHosts;
  // Which activity this page is in.
  role: "main" | "takeover";
  // The app's own.
  version: string;
  // What it was built from, for the settings.
  commit: string;
  appId: string;
  // Built from source: only asked to update for a computer that needs it.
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
        notice={notice}
        now={update.now}
        onUpdate={update.download}
        onClose={isTakeover ? link.closeTakeover : undefined}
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
        hosts={hosts}
        state={state}
        screen={screen}
        version={version}
        commit={commit}
        appId={appId}
        isDevBuild={isDevBuild}
        update={update}
      />
      {notice && (
        <UpdateReminderDialog
          isOpen={notice.level === "reminder" && !isReminderPutOff}
          notice={notice}
          onUpdate={update.download}
          onLater={() => setIsReminderPutOff(true)}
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
  commit: string;
  appId: string;
  isDevBuild: boolean;
  update: AppUpdate;
}

function Main({
  link,
  hosts,
  state,
  screen,
  ...updateProps
}: ScreenProps & {
  hosts: ThreadHosts;
  screen: ReturnType<typeof useScreen>;
} & UpdateProps) {
  const current = state.computers.find((c) => c.id === state.currentId);
  const currentId = current?.id;
  useEffect(() => {
    if (currentId) rememberMessageBox(currentId, screen);
  }, [currentId, screen]);
  if (!current || screen === "connect") {
    return (
      <AddComputer
        link={link}
        state={state}
        isAnother={current !== undefined}
        onUpdate={updateProps.update.download}
      />
    );
  }
  if (screen !== null && typeof screen === "object" && "settingsOf" in screen) {
    return (
      <Settings
        link={link}
        hosts={hosts}
        state={state}
        current={current}
        screen={screen}
        {...updateProps}
      />
    );
  }
  const threadsScreen = (menu: ThreadMenuRef | ProjectMenuRef | null) => (
    <Threads
      link={link}
      host={hosts.of(current.id)}
      state={state}
      current={current}
      menu={menu && "menuOf" in menu ? menu : null}
      projectMenu={menu && "menuOfProject" in menu ? menu : null}
      isComputersOpen={screen === "computers"}
      isSearchOpen={screen === "search"}
      isFilterOpen={screen === "filter"}
      isLimitsOpen={screen === "limits"}
      update={updateProps.update}
      isDevBuild={updateProps.isDevBuild}
    />
  );
  // Whatever was open is of a computer this app can't talk to any more: that
  // screen says so, and leads to the others.
  if (current.outdated) return threadsScreen(null);
  if (screen !== null && typeof screen === "object" && "newThread" in screen) {
    return (
      <NewThread
        key={current.id}
        link={link}
        host={hosts.of(current.id)}
        current={current}
        screen={screen}
      />
    );
  }
  if (screen !== null && typeof screen === "object") {
    if ("menuOf" in screen || "menuOfProject" in screen) {
      return threadsScreen(screen);
    }
    const shared = { link, host: hosts.of(current.id), current };
    if ("boardOf" in screen) {
      return (
        <Board
          key={`${current.id} ${screen.boardOf}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("diffOf" in screen) {
      return (
        <Diff
          key={`${current.id} ${JSON.stringify(screen.diffOf)}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("filesOf" in screen) {
      return (
        <Files
          key={`${current.id} ${JSON.stringify(screen.filesOf)}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("gitOf" in screen) {
      return (
        <Git
          key={`${current.id} ${JSON.stringify(screen.gitOf)}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("fileOf" in screen) {
      return (
        <File
          key={`${current.id} ${JSON.stringify([screen.fileOf, screen.path, screen.lines])}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("newTaskIn" in screen) {
      return (
        <NewTask
          key={`${current.id} ${screen.newTaskIn}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("taskId" in screen) {
      return (
        <Task
          key={`${current.id} ${screen.taskId}`}
          {...shared}
          screen={screen}
        />
      );
    }
    return (
      <Thread
        key={`${current.id} ${screen.threadId}`}
        {...shared}
        screen={screen}
      />
    );
  }
  return threadsScreen(null);
}

interface ScreenProps {
  link: HostLink;
  state: LinkState;
}

const computerOf = (computer: ComputerLink): MobileComputer => ({
  id: computer.id,
  connection: connectionOf(computer),
  waiting: waitingCount(computer),
  isTakeoverOn: computer.isTakeoverOn,
  access: knownAccess(computer),
});

// Picking a computer, then waiting for its user to accept.
function AddComputer({
  link,
  state,
  isAnother,
  onUpdate,
}: ScreenProps & { isAnother: boolean; onUpdate: () => void }) {
  const { adding, computers } = state;
  const [isAdded, setIsAdded] = useState<(c: ComputerLink) => boolean>();
  const isDone = isAdded !== undefined && computers.some(isAdded);

  // The first computer needs no way back: there was only this screen.
  useEffect(() => {
    if (isDone && isAnother && window.location.hash === "#connect") goBack();
  }, [isDone, isAnother]);

  // Leaving gives up.
  useEffect(() => () => void link.cancelAdding(), [link]);

  const connect = async (address: string) => {
    await link.requestAccess();
    await link.connect(address);
    setIsAdded(() => (c: ComputerLink) => c.address === address);
  };

  if (adding?.outdated) {
    return (
      <ComputerUpdateScreen
        connection={connectionOf(adding)}
        onUpdate={onUpdate}
        onRetry={() => connect(adding.address)}
        onBack={link.cancelAdding}
      />
    );
  }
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
      onConnect={connect}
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

/** Whether the agent of the thread that was asked about last can sum it up, once
 * the computer has said. */
function useCanCompact({ picks }: ThreadHost, threadId: string | null) {
  const [compactable, setCompactable] = useState<string | null>(null);
  useEffect(() => {
    if (!threadId) return;
    let isStale = false;
    picks.load(threadId, false).then(
      ({ canCompact }) => {
        if (!isStale) setCompactable(canCompact ? threadId : null);
      },
      // It's not offered then.
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [picks, threadId]);
  return compactable;
}

function Threads({
  link,
  host,
  state,
  current,
  menu,
  projectMenu,
  isComputersOpen,
  isSearchOpen,
  isFilterOpen,
  isLimitsOpen,
  update,
  isDevBuild,
}: ScreenProps & {
  host: ThreadHost;
  current: ComputerLink;
  menu: ThreadMenuRef | null;
  projectMenu: ProjectMenuRef | null;
  isComputersOpen: boolean;
  isSearchOpen: boolean;
  isFilterOpen: boolean;
  isLimitsOpen: boolean;
  update: AppUpdate;
  isDevBuild: boolean;
}) {
  const listView = useThreadsView();
  const limits = useHomeLimits(host, current);
  const isConnected = current.phase === "connected";
  // It's still to be seen while its menu slides away.
  const [menuOf, setMenuOf] = useState(menu?.menuOf ?? null);
  if (menu && menu.menuOf !== menuOf) setMenuOf(menu.menuOf);
  const [query, setQuery] = useState("");
  const { done, prompts, projects, threads } = current;
  const withoutTasks = listView.view.taskThreads === "hide";
  const donePages = useDoneThreads(host, current, {
    isOn: listView.isDoneOpen,
    first: VISIBLE_DONE,
    withoutTasks,
  });
  const isSearching = isSearchOpen && query.trim() !== "";
  const found = useDoneThreads(host, current, { isOn: isSearching, query });
  const menuThread =
    [...threads, ...donePages.threads].find((t) => t.id === menuOf) ?? null;
  const canWrite =
    current.features !== null && whyNot(current, "compose", "write") === null;
  const actions = useThreadActions({
    host,
    current,
    thread: menuThread && { kind: "thread", thread: menuThread },
    sheet: menu?.sheet ?? null,
    canCompact:
      useCanCompact(host, menu && canWrite ? menu.menuOf : null) === menuOf,
  });
  const mention = useMentionThread(host, current);
  const [menuOfProject, setMenuOfProject] = useState(
    projectMenu?.menuOfProject ?? null,
  );
  if (projectMenu && projectMenu.menuOfProject !== menuOfProject) {
    setMenuOfProject(projectMenu.menuOfProject);
  }
  const projectActions = useProjectActions({
    host,
    current,
    projectId: menuOfProject,
    onMention: mention,
  });
  const onProjectMenuSheetChange = useSheet(
    projectMenu?.sheet ?? null,
    (sheet: ProjectActionSheet) => {
      if (projectMenu) replaceScreen({ ...projectMenu, sheet });
    },
  );
  const { board } = host.api;
  const askBoards = useCallback(() => board.listSummaries(), [board]);
  const hasBoards = isConnected && current.features?.includes("board") === true;
  const boards = useAnswer("", isSearchOpen && hasBoards ? askBoards : null);
  const projectIcons = useProjectIcons(host, current);
  const onMenuSheetChange = useSheet(
    menu?.sheet ?? null,
    (sheet: ThreadActionSheet) => {
      if (menu) replaceScreen({ ...menu, sheet });
    },
  );

  // It was finished or deleted meanwhile.
  const goneId = menu && !menuThread ? menu.menuOf : null;
  useEffect(() => {
    if (goneId) closeThreadActions(goneId);
  }, [goneId]);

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
      isFilterOpen={isFilterOpen}
      onFilterOpenChange={(isOpen) => {
        if (isOpen) openScreen("filter");
        else if (isFilterOpen) goBack();
      }}
      {...limits}
      isLimitsOpen={isLimitsOpen}
      onLimitsOpenChange={(isOpen) => {
        if (isOpen) openScreen("limits");
        else if (isLimitsOpen) goBack();
      }}
      onSelectComputer={(id) => {
        link.showComputer(id);
        goBack();
      }}
      onAddComputer={() => replaceScreen("connect")}
      projects={projects}
      threads={threads}
      prompts={prompts}
      done={{
        ...donePages,
        count: done ? done.count - (withoutTasks ? done.taskCount : 0) : 0,
        onLoadMore: donePages.loadMore,
      }}
      search={{
        query,
        onQueryChange: setQuery,
        done: isSearching ? found.threads : [],
        withTasks: (boards.answer ?? [])
          .filter((b) => b.backlog + b.todo + b.inProgress + b.review + b.done)
          .map((b) => b.projectRoot),
        isLoading: found.isLoading,
        note:
          isSearching && done?.count && (found.error || !isConnected)
            ? "Done threads couldn't be searched."
            : undefined,
      }}
      onOpenBoard={(boardOf) => openScreen({ boardOf, sheet: null })}
      onOpenThread={(threadId) =>
        openScreen({ threadId, parentId: null, sheet: null })
      }
      onOpenThreadMenu={(id) => openScreen({ menuOf: id, sheet: "menu" })}
      menuThread={menuThread}
      menuSheet={menu?.sheet ?? null}
      onMenuSheetChange={onMenuSheetChange}
      actions={{
        ...actions,
        onMention:
          menuThread && mention ? () => mention(menuThread.id) : undefined,
      }}
      projectIcons={projectIcons}
      onOpenProjectMenu={(id) =>
        openScreen({ menuOfProject: id, sheet: "menu" })
      }
      menuProject={projects.find((p) => p.id === menuOfProject) ?? null}
      projectMenuSheet={projectMenu?.sheet ?? null}
      onProjectMenuSheetChange={onProjectMenuSheetChange}
      projectActions={projectActions}
      onNewThread={(projectId) => {
        prepareNewThread(host.drafts, current.id, projectId);
        openScreen({ newThread: { sheet: null } });
      }}
      isSearchOpen={isSearchOpen}
      onSearchOpenChange={(isOpen) => {
        if (isOpen) {
          setQuery("");
          openScreen("search");
        } else if (isSearchOpen) goBack();
      }}
      onOpenFound={(threadId) =>
        replaceScreen({ threadId, parentId: null, sheet: null })
      }
      onOpenFoundBoard={(boardOf) => replaceScreen({ boardOf, sheet: null })}
      onOpenSettings={() => openScreen({ settingsOf: null, sheet: null })}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
      update={
        update.notice?.level === "banner" || update.notice?.level === "reminder"
          ? update.notice
          : undefined
      }
      onUpdate={update.download}
      isDevBuild={isDevBuild}
    />
  );
}

function Settings({
  link,
  hosts,
  state,
  current,
  screen,
  version,
  commit,
  appId,
  isDevBuild,
  update,
}: ScreenProps & {
  hosts: ThreadHosts;
  current: ComputerLink;
  screen: SettingsScreenRef;
} & UpdateProps) {
  const { computers } = state;
  // It may have been removed since.
  const shown = computers.find((c) => c.id === screen.settingsOf) ?? current;
  const { id } = shown;
  const host = hosts.of(id);
  const preferences = useDevicePreferences();
  const quotas = useQuotas(host, shown, preferences.showUsageInSidebar);
  const [limitAgents, setLimitAgents] = useLimitAgents(id);
  const canAsk =
    shown.phase === "connected" &&
    shown.features?.includes("preferences") === true;
  const sends = useAnswer(id, canAsk ? host.loadSends : null);
  const onSheetChange = useSheet(screen.sheet, (sheet) =>
    openScreen({ ...screen, sheet }),
  );
  return (
    <MobileSettingsScreen
      computers={computers.map(computerOf)}
      homeId={current.id}
      computer={computerOf(shown)}
      onShowComputer={(settingsOf) =>
        replaceUnderSheet({ settingsOf, sheet: null })
      }
      onAddComputer={() => replaceScreen("connect")}
      onRemove={(removedId) => {
        // Without a computer there are no settings to come back to.
        if (computers.length === 1) goBackFrom(whereIsIt(), sheetDepth() + 1);
        link.removeComputer(removedId);
        hosts.forget(removedId);
      }}
      cannotWrite={
        (knownAccess(shown) && whyNot(shown, "compose", "write")) ?? undefined
      }
      sends={sends.answer}
      quotas={quotas}
      limitAgents={limitAgents}
      onLimitAgentsChange={setLimitAgents}
      preferences={preferences}
      onPreferencesChange={changeDevicePreferences}
      sheet={screen.sheet}
      onSheetChange={onSheetChange}
      isTakeoverPaused={state.isTakeoverPaused}
      onTakeoverPausedChange={link.setTakeoverPaused}
      onTakeoverChange={link.setTakeover}
      access={state.access}
      onAllow={link.openSystemSetting}
      onBack={goBack}
      version={version}
      commit={commit}
      appId={appId}
      newerVersion={update.notice?.newest.version}
      isLatest={update.isLatest}
      onDownloadLatest={update.download}
      isDevBuild={isDevBuild}
      onDemoEvent={
        computers.some((c) => c.isDemo)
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

  const send = useSendAnswer(link, shown?.computer ?? null);

  if (!shown) return null;
  const { computer } = shown;

  return (
    <TakeoverScreen
      connection={connectionOf(computer)}
      threads={computer.threads}
      prompts={[shown, ...queue.filter((w) => w !== shown)].map(
        ({ prompt }) => prompt,
      )}
      onAnswerPermission={(requestId, approved, feedback) =>
        send({ type: "answer_permission", requestId, approved, feedback })
      }
      canRejectWithFeedback={takesPlanFeedback(computer)}
      onAnswerQuestion={(requestId, answer) =>
        send({ type: "answer_elicitation", requestId, answer })
      }
      onDismiss={link.closeTakeover}
    />
  );
}
