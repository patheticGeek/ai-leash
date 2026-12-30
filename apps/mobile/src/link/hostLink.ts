import type {
  ClientMessage,
  ProtocolSide,
  ProtocolVersions,
  RemoteState,
} from "@ai-leash/core/remote";
import type { FromHost, ToHost } from "@ai-leash/core/types";
import type { FoundComputer, MobileAccess } from "@ai-leash/ui/mobile";

/** The connection to one computer and what that last said (`Link.state` in
 * Kotlin). */
export interface ComputerLink extends RemoteState {
  /** The phone's own name for it. */
  id: string;
  /** `RemoteHost.id`; null until it has said. */
  hostId: string | null;
  /** Empty for the demo. */
  address: string;
  isDemo: boolean;
  /** Its address until it has said. */
  name: string;
  // `pairing`: its user is being asked. `refused`: that failed, or it said no;
  // `off`: the user disconnected. It isn't trying again after either.
  phase:
    | "off"
    | "connecting"
    | "pairing"
    | "connected"
    | "retrying"
    | "refused";
  /** This connection is: not to a computer whose app is too old for it. */
  isEncrypted: boolean;
  /** Why it's retrying, or was refused. */
  detail: string | null;
  /** `refused` because this one's app is too old for the other's. Tried again
   * when the user opens the app: one of the two may be updated by then. */
  outdated: ProtocolSide | null;
  /** Epoch ms, while `retrying`. */
  retryAt: number | null;
  /** The newest version of the messages each of the two knows; null until the
   * computer has said. */
  protocols: ProtocolVersions | null;
  /** Its prompts take over the whole screen, unless that's paused. */
  isTakeoverOn: boolean;
}

/** All of the phone's connections (`Links.state` in Kotlin). */
export interface LinkState {
  /** Those it's paired with, in the order they were added. */
  computers: ComputerLink[];
  /** The one the screens show; null when there are none. */
  currentId: string | null;
  /** The one the user is adding, until it says welcome: then it's in
   * `computers`, and current. */
  adding: ComputerLink | null;
  /** No computer takes over the screen, whatever its `isTakeoverOn`. The
   * ongoing notification has a button for it. */
  isTakeoverPaused: boolean;
  /** The user turned it on, for one computer or again for all, and it waits for
   * what Android has to allow (`access`). It goes on by itself once that's so. */
  isTakeoverAsked: boolean;
  /** The computers on the network, between start and stopDiscovery: also
   * those in `computers`. */
  found: FoundComputer[];
  access: MobileAccess;
  /** The thread a notification was tapped for, until `threadOpened`. Its
   * computer is made the current one with it. */
  threadToOpen: { computerId: string; threadId: string } | null;
}

export type DemoEvent =
  | "permission"
  | "question"
  | "finished"
  | "failed"
  | "usage_limit"
  | "drop";

/** The phone's links to its computers, as the screens use it. On the phone the
 * `host-link` plugin's (`nativeLink`), in a browser the demo's only. */
export interface HostLink {
  /** Null until it's known. */
  getState: () => LinkState | null;
  subscribe: (listener: () => void) => () => void;

  /** Asks to pair if the computer doesn't know this phone. One the phone
   * knows is shown, and connected to again. */
  connect: (address: string) => Promise<void>;
  connectDemo: () => Promise<void>;
  cancelAdding: () => Promise<void>;
  /** `LinkState.threadToOpen`'s screen is open. */
  threadOpened: () => Promise<void>;
  /** What's kept of a computer to read without it, in Android's cache folder:
   * gone when Android needs the room, or with the computer. Null: there's
   * nothing by that name. */
  readKept: (computerId: string, name: string) => Promise<string | null>;
  writeKept: (computerId: string, name: string, text: string) => Promise<void>;
  removeComputer: (computerId: string) => Promise<void>;
  showComputer: (computerId: string) => Promise<void>;
  /** For every connection that waits to try again. */
  retryNow: () => Promise<void>;
  startDiscovery: () => Promise<void>;
  stopDiscovery: () => Promise<void>;
  /** Rejects when it isn't connected. */
  send: (computerId: string, message: ClientMessage | ToHost) => Promise<void>;
  /** Hears the host API's messages (`hostTransport.ts`), which aren't in the
   * state. Another of the app's pages may have asked for them. */
  onMessage: (
    listener: (computerId: string, message: FromHost) => void,
  ) => () => void;

  /** On, it also ends the pause. Either may first set `isTakeoverAsked`. */
  setTakeover: (computerId: string, isOn: boolean) => Promise<void>;
  setTakeoverPaused: (isPaused: boolean) => Promise<void>;
  /** Leaves it as it was. */
  cancelTakeoverAsk: () => Promise<void>;
  /** Asks for the permissions Android asks about in a dialog. */
  requestAccess: () => Promise<void>;
  openSystemSetting: (key: keyof MobileAccess) => Promise<void>;
  /** With the phone's camera app: null if the user took none. */
  takePhoto: () => Promise<File | null>;
  openTakeover: () => Promise<void>;
  closeTakeover: () => Promise<void>;

  runDemoEvent: (event: DemoEvent, delayMs: number) => Promise<void>;
}
