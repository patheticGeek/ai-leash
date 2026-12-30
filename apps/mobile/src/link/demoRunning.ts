// The Actions of the demo's one project that has some, which the user can add
// to, run and stop, what they and the agents' background terminals say, and the
// user's own shells (`demoShells`). Made up, as all of the demo.

import type {
  Action,
  BackgroundTerminal,
  CheckoutRef,
  TerminalOutput,
  TerminalState,
} from "@ai-leash/core/types";
import type { DemoDesk } from "./demoDesk";
import { type DemoPart, notFound } from "./demoPart";
import { demoShells } from "./demoShells";

const PROJECT = "demo-studio";

const SERVES = `
> studio@0.2.0 dev
> vite

  VITE v7.1.3  ready in 412 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
`;

const PASSES = `
> studio@0.2.0 test
> vitest run

 ✓ src/cart.test.ts (6 tests) 41ms
 ✓ src/upload.test.ts (4 tests) 388ms

 Test Files  2 passed (2)
      Tests  10 passed (10)
`;

/** What a command says in the demo. */
const saidBy = (command: string) =>
  command.includes("test") ? PASSES : SERVES;

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** All of it, from the start. */
const said = (text: string): TerminalOutput => ({
  offset: 0,
  data: base64(new TextEncoder().encode(text)),
});

const bytesOf = ({ data }: TerminalOutput) =>
  Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

const now = () => Math.floor(Date.now() / 1000);

const first = (timeAt: (at: number) => number): Action[] => [
  {
    id: "demo-dev",
    name: "dev",
    command: "npm run dev",
    run: {
      terminalId: "demo-run-dev",
      status: "running",
      startedAt: timeAt(-720),
    },
    isLastRun: true,
  },
  {
    id: "demo-test",
    name: "test",
    command: "npm test",
    run: {
      terminalId: "demo-run-test",
      status: "exited",
      exitCode: 0,
      startedAt: timeAt(-3600),
      endedAt: timeAt(-3588),
    },
  },
];

/** `background`: the ones an agent started in a thread. */
export function running(
  desk: DemoDesk,
  background: (threadId: string) => BackgroundTerminal[],
): DemoPart {
  const lists = new Map<string, Action[]>();
  const shells = demoShells(now);
  let made = 0;

  function projectOf(checkout: CheckoutRef): string {
    const id =
      checkout.projectId ??
      desk.threadOf(checkout.threadId ?? "")?.projectId ??
      undefined;
    if (!id) throw notFound("That project is gone.");
    return id;
  }

  function actionsOf(checkout: CheckoutRef): Action[] {
    const project = projectOf(checkout);
    const known = lists.get(project);
    if (known) return known;
    const actions = project === PROJECT ? first(desk.timeAt) : [];
    lists.set(project, actions);
    return actions;
  }

  function change(
    checkout: CheckoutRef,
    actionId: string,
    changed: (action: Action) => Action,
  ): Action {
    const actions = actionsOf(checkout);
    const found = actions.find((a) => a.id === actionId);
    if (!found) throw notFound("That action is gone.");
    const next = changed(found);
    lists.set(
      projectOf(checkout),
      actions.map((a) => (a === found ? next : a)),
    );
    return next;
  }

  function terminalOf(terminalId: string): TerminalState {
    const shell = shells.stateOf(terminalId, said);
    if (shell) return shell;
    const size = { cols: 80, rows: 24 };
    for (const actions of lists.values()) {
      for (const { command, run } of actions) {
        if (run?.terminalId !== terminalId) continue;
        const { status, exitCode, startedAt } = run;
        return {
          info: {
            command,
            status,
            exitCode,
            startedAt,
            runId: terminalId,
            ...size,
          },
          output: said(saidBy(command)),
        };
      }
    }
    for (const thread of desk.threads()) {
      const found = background(thread.id).find((t) => t.id === terminalId);
      if (!found) continue;
      const { command, status, startedAt } = found;
      return {
        info: {
          command,
          status,
          startedAt,
          runId: terminalId,
          ...size,
        },
        output: said(SERVES),
      };
    }
    throw notFound("That terminal is gone.");
  }

  return {
    methods: {
      "terminals.start": ({ terminalId, checkout, cols, rows }) =>
        shells.start(terminalId, projectOf(checkout), cols, rows),
      "terminals.write": ({ terminalId, text }) => {
        shells.write(terminalId, text);
        return {};
      },
      "terminals.resize": ({ terminalId, cols, rows }) => {
        shells.resize(terminalId, cols, rows);
        return {};
      },
      "terminals.set_title": ({ terminalId, title }) => {
        shells.retitle(terminalId, title);
        return {};
      },
      "terminals.set_name": ({ terminalId, name }) => {
        shells.rename(terminalId, name);
        return {};
      },
      "terminals.close": ({ terminalId }) => {
        shells.close(terminalId);
        return {};
      },
      "actions.create": ({ checkout, name, command }) => {
        const action = { id: `demo-action-${++made}`, name, command };
        lists.set(projectOf(checkout), [...actionsOf(checkout), action]);
        return { action };
      },
      "actions.update": ({ checkout, actionId, name, command }) => {
        change(checkout, actionId, (action) => ({
          ...action,
          name: name ?? action.name,
          command: command ?? action.command,
        }));
        return {};
      },
      "actions.delete": ({ checkout, actionId }) => {
        lists.set(
          projectOf(checkout),
          actionsOf(checkout).filter((a) => a.id !== actionId),
        );
        return {};
      },
      "actions.run": ({ checkout, actionId }) => {
        lists.set(
          projectOf(checkout),
          actionsOf(checkout).map((a) => ({ ...a, isLastRun: undefined })),
        );
        const action = change(checkout, actionId, (action) => ({
          ...action,
          run: {
            terminalId: `demo-run-${++made}`,
            status: "running",
            startedAt: now(),
          },
          isLastRun: true,
        }));
        return { action };
      },
      "actions.stop": ({ checkout, actionId }) => {
        change(checkout, actionId, (action) => ({
          ...action,
          run: action.run && {
            ...action.run,
            status: "stopped",
            endedAt: now(),
          },
        }));
        return {};
      },
    },
    topics: {
      actions: {
        state: (checkout) => ({ actions: actionsOf(checkout) }),
        changes: ({ actions }) => [{ type: "changed", actions }],
      },
      terminals: {
        state: ({ checkout }) => ({
          terminals: checkout ? shells.listIn(projectOf(checkout)) : [],
        }),
        changes: ({ terminals }) => [{ type: "changed", terminals }],
      },
      terminal: {
        state: ({ terminalId }) => terminalOf(terminalId),
        changes: ({ info, output }, before) => {
          const bytes = bytesOf(output);
          const offset = bytesOf(before.output).length;
          const more = bytes.subarray(offset);
          return [
            ...(more.length > 0
              ? [
                  {
                    type: "output" as const,
                    output: { offset, data: base64(more) },
                  },
                ]
              : []),
            { type: "info" as const, info },
          ];
        },
      },
    },
    forget: () => {
      lists.clear();
      shells.forget();
    },
  };
}
