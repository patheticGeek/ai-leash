import { COMPOSER, PREFERENCES, useTopic } from "@ai-leash/client/topics";
import {
  type AnswerablePrompt,
  isAnswerable,
  pushedLists,
  supports,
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
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Actions } from "./Actions";
import { knownAccess, whyNot, whyTooOld } from "./access";
import { Board } from "./Board";
import { ComputerSettings } from "./ComputerSettings";
import { connectAgain, connectionOf, useAnswers } from "./connection";
import { Diff } from "./Diff";
import {
  changeDevicePreferences,
  forgetLimitAgents,
  useDevicePreferences,
} from "./devicePreferences";
import { forgetDrafts } from "./drafts";
import { explain } from "./errors";
import { File } from "./File";
import { Files } from "./Files";
import { Git } from "./Git";
import type { ComputerHost, ComputerHosts } from "./link/computerHosts";
import type {
  ComputerLink,
  DemoEvent,
  HostLink,
  LinkState,
} from "./link/hostLink";
import { NewTask } from "./NewTask";
import { NewThread } from "./NewThread";
import { forgetNewTasks } from "./newTaskDraft";
import { forgetNewThread, prepareNewThread } from "./newThreadSettings";
import { Output } from "./Output";
import { hasProjectThread, openedProjectThread } from "./projectThread";
import { Shell } from "./Shell";
import { Task } from "./Task";
import { Terminals } from "./Terminals";
import { Thread } from "./Thread";
import { useAppUpdate } from "./useAppUpdate";
import { useDoneThreads } from "./useDoneThreads";
import { type ComputerLists, useLists } from "./useLists";
import { rememberMessageBox, useMentionThread } from "./useMentionThread";
import { useProjectActions } from "./useProjectActions";
import { useProjectIcons } from "./useProjectIcons";
import { useHomeLimits, useLimitAgents, useQuotas } from "./useQuotas";
import {
  closeThreadActions,
  goBack,
  goBackFrom,
  isStillAt,
  openScreen,
  openThread,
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
import { useThreadSearch } from "./useThreadSearch";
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
  // What `link`'s computers are asked for.
  hosts: ComputerHosts;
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
  useNotifiedThread(link, role === "main" ? state : null);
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
    return <Takeover link={link} hosts={hosts} state={state} />;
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

/** Opens the thread a notification was tapped for, once its computer is the one
 * shown. */
function useNotifiedThread(link: HostLink, state: LinkState | null) {
  const asked = state?.threadToOpen;
  const threadId =
    asked && asked.computerId === state?.currentId ? asked.threadId : null;
  useEffect(() => {
    if (!threadId) return;
    link.threadOpened();
    openThread(threadId);
  }, [link, threadId]);
}

interface UpdateProps {
  screen: ReturnType<typeof useScreen>;
  version: string;
  commit: string;
  appId: string;
  isDevBuild: boolean;
  update: AppUpdate;
}

function Main(props: ScreenProps & { hosts: ComputerHosts } & UpdateProps) {
  const { link, state, screen } = props;
  const current = state.computers.find((c) => c.id === state.currentId);
  if (!current || screen === "connect") {
    return (
      <AddComputer
        link={link}
        state={state}
        isAnother={current !== undefined}
        onUpdate={props.update.download}
      />
    );
  }
  return <Computer key={current.id} {...props} current={current} />;
}

// The one the app is on. Its lists stay followed from one screen to the next.
function Computer({
  link,
  hosts,
  state,
  current,
  screen,
  ...updateProps
}: ScreenProps & {
  hosts: ComputerHosts;
  current: ComputerLink;
} & UpdateProps) {
  const host = hosts(current.id);
  const lists = useLists(host, current);
  useEffect(() => {
    rememberMessageBox(current.id, screen, lists.all);
  }, [current.id, screen, lists]);
  // What's written while there was no connection.
  const canSave =
    current.phase === "connected" &&
    supports(current, "drafts.save") &&
    current.access.level === "read_write";
  useEffect(() => {
    if (canSave) void host.drafts.sync();
  }, [host, canSave]);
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
      state={state}
      current={current}
      lists={lists}
      host={host}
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
        computer={host}
        current={current}
        lists={lists}
        screen={screen}
      />
    );
  }
  if (screen !== null && typeof screen === "object") {
    if ("menuOf" in screen || "menuOfProject" in screen) {
      return threadsScreen(screen);
    }
    const shared = { link, computer: host, current, lists };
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
    if ("actionsOf" in screen) {
      return (
        <Actions
          key={`${current.id} ${JSON.stringify(screen.actionsOf)}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("terminalsOf" in screen) {
      return (
        <Terminals
          key={`${current.id} ${JSON.stringify(screen.terminalsOf)}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("shellOf" in screen) {
      return (
        <Shell
          key={`${current.id} ${screen.terminalId}`}
          {...shared}
          screen={screen}
        />
      );
    }
    if ("outputOf" in screen) {
      const { outputOf, actionId, terminalId } = screen;
      return (
        <Output
          key={`${current.id} ${JSON.stringify([outputOf, actionId, terminalId])}`}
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
        key={screen.threadId}
        link={link}
        hosts={hosts}
        current={current}
        lists={lists}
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

function Threads({
  link,
  state,
  current,
  lists,
  host,
  menu,
  projectMenu,
  isComputersOpen,
  isSearchOpen,
  isFilterOpen,
  isLimitsOpen,
  update,
  isDevBuild,
}: ScreenProps & {
  current: ComputerLink;
  lists: ComputerLists;
  host: ComputerHost;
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
  const { listed } = lists;
  const done = useDoneThreads(host, current, lists, {
    isOpen: listView.isDoneOpen,
    view: listView.view,
  });
  const search = useThreadSearch(host, current, lists, isSearchOpen);
  const limits = useHomeLimits(host, current);
  // It's still to be seen while its menu slides away.
  const [menuOf, setMenuOf] = useState(menu?.menuOf ?? null);
  if (menu && menu.menuOf !== menuOf) setMenuOf(menu.menuOf);
  const menuThread = listed.threads.find((t) => t.id === menuOf) ?? null;
  const canWrite =
    current.methods !== null &&
    whyNot(current, "threads.send", "write") === null;
  const { value: composer } = useTopic(
    host.topics,
    COMPOSER,
    menuThread && canWrite ? { threadId: menuThread.id } : null,
  );
  const actions = useThreadActions({
    computer: host,
    current,
    thread: menuThread && { kind: "thread", thread: menuThread },
    sheet: menu?.sheet ?? null,
    canCompact: composer?.options.canCompact === true,
  });
  const mention = useMentionThread(host, current, lists);
  const [menuOfProject, setMenuOfProject] = useState(
    projectMenu?.menuOfProject ?? null,
  );
  if (projectMenu && projectMenu.menuOfProject !== menuOfProject) {
    setMenuOfProject(projectMenu.menuOfProject);
  }
  const projectActions = useProjectActions({
    computer: host,
    current,
    lists,
    projectId: menuOfProject,
    onMention: mention,
  });
  const onProjectMenuSheetChange = useSheet(
    projectMenu?.sheet ?? null,
    (sheet: ProjectActionSheet) => {
      if (projectMenu) replaceScreen({ ...projectMenu, sheet });
    },
  );
  const projectIcons = useProjectIcons(host, current, listed.projects);
  const { projectOpens } = useDevicePreferences();
  const showToast = useToast();
  /** Of a project that has one, or can. */
  async function openProjectThread(
    projectId: string,
    open: typeof openScreen | typeof replaceScreen,
  ) {
    const place = whereIsIt();
    try {
      const threadId = await openedProjectThread(host, lists, projectId);
      if (isStillAt(place)) open({ threadId, parentId: null, sheet: null });
    } catch (e) {
      showToast({ type: "error", body: explain(e) });
    }
  }
  const onMenuSheetChange = useSheet(
    menu?.sheet ?? null,
    (sheet: ThreadActionSheet) => {
      if (menu) replaceScreen({ ...menu, sheet });
    },
  );

  // It was deleted meanwhile, or finished further down than what's loaded.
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
      {...listed}
      prompts={current.prompts}
      done={done}
      search={search}
      onOpenBoard={(id) => {
        if (projectOpens === "thread" && hasProjectThread(current, lists, id)) {
          void openProjectThread(id, openScreen);
        } else openScreen({ boardOf: id, sheet: null });
      }}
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
      menuProject={listed.projects.find((p) => p.id === menuOfProject) ?? null}
      projectMenuSheet={projectMenu?.sheet ?? null}
      onProjectMenuSheetChange={onProjectMenuSheetChange}
      projectActions={{
        ...projectActions,
        onOpenBoard:
          menuOfProject !== null && projectOpens === "thread"
            ? () => replaceScreen({ boardOf: menuOfProject, sheet: null })
            : undefined,
        onOpenThread:
          menuOfProject !== null &&
          projectOpens === "board" &&
          hasProjectThread(current, lists, menuOfProject)
            ? () => void openProjectThread(menuOfProject, replaceScreen)
            : undefined,
      }}
      onNewThread={(projectId) => {
        prepareNewThread(current.id, host.drafts, projectId);
        openScreen({ newThread: { sheet: null } });
      }}
      isSearchOpen={isSearchOpen}
      onSearchOpenChange={(isOpen) => {
        if (isOpen) {
          search.onQueryChange("");
          openScreen("search");
        } else if (isSearchOpen) goBack();
      }}
      onOpenFound={(threadId) =>
        replaceScreen({ threadId, parentId: null, sheet: null })
      }
      onOpenFoundBoard={(boardOf) => replaceScreen({ boardOf, sheet: null })}
      onOpenSettings={() => openScreen({ settingsOf: null, sheet: null })}
      onRetry={link.retryNow}
      listError={lists.error ?? undefined}
      onRetryList={lists.retry}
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
  hosts: ComputerHosts;
  current: ComputerLink;
  screen: SettingsScreenRef;
} & Omit<UpdateProps, "screen">) {
  const { computers } = state;
  // It may have been removed since.
  const shown = computers.find((c) => c.id === screen.settingsOf) ?? current;
  const computer = hosts(shown.id);
  const preferences = useDevicePreferences();
  const quotas = useQuotas(computer, shown);
  const [limitAgents, setLimitAgents] = useLimitAgents(shown.id);
  const sends = useTopic(
    computer.topics,
    PREFERENCES,
    shown.phase === "connected" && supports(shown, "preferences") ? {} : null,
  ).value?.sends;
  const onSheetChange = useSheet(screen.sheet, (sheet) =>
    openScreen({ ...screen, sheet }),
  );
  const { page } = screen;
  if (page) {
    return (
      <ComputerSettings
        key={`${shown.id} ${page}`}
        link={link}
        computer={computer}
        shown={shown}
        screen={{ ...screen, page }}
      />
    );
  }
  return (
    <MobileSettingsScreen
      computers={computers.map(computerOf)}
      computer={computerOf(shown)}
      onShowComputer={(settingsOf) =>
        replaceUnderSheet({ settingsOf, sheet: null })
      }
      onAddComputer={() => replaceScreen("connect")}
      onRemove={(id) => {
        // Without a computer there are no settings to come back to.
        if (computers.length === 1) goBackFrom(whereIsIt(), sheetDepth() + 1);
        link.removeComputer(id);
        forgetDrafts(hosts(id).drafts, id);
        forgetNewThread(id);
        forgetNewTasks(id);
        forgetLimitAgents(id);
      }}
      cannotWrite={
        (knownAccess(shown) && whyNot(shown, "threads.send", "write")) ??
        undefined
      }
      sends={sends ?? null}
      onOpenPage={(page) =>
        openScreen({ settingsOf: shown.id, sheet: null, page })
      }
      arePagesDisabled={!knownAccess(shown)}
      agentsUnavailable={
        whyTooOld(shown, "agents.check", "see its agents") ?? undefined
      }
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

function Takeover({
  link,
  hosts,
  state,
}: ScreenProps & { hosts: ComputerHosts }) {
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

  const answers = useAnswers(link, hosts, shown?.computer ?? null);

  if (!shown) return null;
  const { computer } = shown;

  return (
    <TakeoverScreen
      connection={connectionOf(computer)}
      {...pushedLists(computer)}
      prompts={[shown, ...queue.filter((w) => w !== shown)].map(
        ({ prompt }) => prompt,
      )}
      {...answers}
      // What goes by the notification service instead has no room for it.
      canRejectWithFeedback={supports(computer, "prompts.answer_permission")}
      onDismiss={link.closeTakeover}
    />
  );
}
