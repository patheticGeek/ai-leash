import { whyNot } from "./access";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import type { ComputerLists } from "./useLists";

const threadOf = ({ all }: ComputerLists, projectId: string) =>
  all.threads.find((t) => t.isBoard && t.projectId === projectId) ?? null;

/** The project's own thread, made now if there's none yet. */
export async function openedProjectThread(
  { host }: ComputerHost,
  lists: ComputerLists,
  projectId: string,
): Promise<string> {
  const own = threadOf(lists, projectId);
  if (own) return own.id;
  const { thread } = await host.request("board.open_thread", { projectId });
  return thread.id;
}

/** There is one, or this phone may have the computer make it. */
export const hasProjectThread = (
  current: ComputerLink,
  lists: ComputerLists,
  projectId: string,
) =>
  threadOf(lists, projectId) !== null ||
  (current.methods !== null &&
    !whyNot(current, "board.open_thread", "open its thread"));
