import { describe, expect, it, vi } from "vitest";
import type { Project } from "../types/index.ts";
import {
  createHostClient,
  HostCallError,
  type StopSignal,
  type Transport,
} from "./index.ts";

const PROJECT: Project = {
  id: "p1",
  rootPath: "/code/shop",
  name: "shop",
  lastOpenedAt: 1,
};

function fakeTransport(request: Transport["request"] = async () => ({})) {
  type Follower = Parameters<Transport["subscribe"]>[2];
  const followers = new Map<string, Follower>();
  const transport: Transport = {
    request,
    subscribe: (topic, _params, handlers) => {
      followers.set(topic, handlers);
      return () => followers.delete(topic);
    },
  };
  return { transport, followers };
}

function fakeSignal() {
  const listeners = new Set<() => void>();
  const signal: { -readonly [K in keyof StopSignal]: StopSignal[K] } = {
    aborted: false,
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  };
  const stop = (reason: unknown) => {
    signal.aborted = true;
    signal.reason = reason;
    for (const listener of listeners) listener();
  };
  return { signal, stop, listeners };
}

describe("createHostClient", () => {
  it("asks by name and gives the answer", async () => {
    const request = vi.fn(async () => ({ project: PROJECT }));
    const host = createHostClient(fakeTransport(request).transport);
    const params = { rootPath: "/code/shop" };
    const { project } = await host.request("projects.add", params);
    expect(project.name).toBe("shop");
    expect(request).toHaveBeenCalledWith("projects.add", params, undefined);
  });

  it("rejects with the host's error, which reads as its message", async () => {
    const said = { code: "not_found", message: "It's gone.", data: { at: 1 } };
    const { transport } = fakeTransport(() => Promise.reject(said));
    const host = createHostClient(transport);
    const params = { projectId: "p1" };
    const error = await host.request("projects.open", params).catch((e) => e);
    expect(error).toBeInstanceOf(HostCallError);
    expect(error).toMatchObject(said);
    expect(String(error)).toBe("It's gone.");
  });

  it("gives what the transport itself says the same shape", async () => {
    const { transport } = fakeTransport(() =>
      Promise.reject("no such command"),
    );
    const host = createHostClient(transport);
    const error = await host.request("projects.list", {}).catch((e) => e);
    expect(error).toMatchObject({
      code: "internal",
      message: "no such command",
    });
    const lost = { code: "no_answer", message: "The connection was lost." };
    const phone = createHostClient(
      fakeTransport(() => Promise.reject(lost)).transport,
    );
    await expect(phone.request("projects.list", {})).rejects.toMatchObject(
      lost,
    );
  });

  it("stops waiting when told to", async () => {
    const { transport } = fakeTransport(() => new Promise(() => {}));
    const host = createHostClient(transport);
    const { signal, stop } = fakeSignal();
    const answer = host.request("projects.list", {}, signal);
    stop("enough");
    await expect(answer).rejects.toBe("enough");
    const late = host.request("projects.list", {}, signal);
    await expect(late).rejects.toBe("enough");
  });

  it("lets go of the signal once it's answered", async () => {
    const host = createHostClient(fakeTransport().transport);
    const { signal, listeners } = fakeSignal();
    await host.request("projects.list", {}, signal);
    await vi.waitFor(() => expect(listeners.size).toBe(0));
  });

  it("follows a topic until it's told to stop", () => {
    const { transport, followers } = fakeTransport();
    const host = createHostClient(transport);
    const heard: unknown[] = [];
    const stop = host.subscribe(
      "projects",
      {},
      {
        onState: (state) => heard.push(state.projects),
        onEvents: (events) => heard.push(...events.map((e) => e.type)),
        onError: (error) => heard.push(error.code),
      },
    );
    const told = followers.get("projects");
    told?.onState({ projects: [PROJECT] });
    told?.onEvents([{ type: "changed", projects: [] }]);
    told?.onError({ code: "internal", message: "Oops." });
    expect(heard).toEqual([[PROJECT], "changed", "internal"]);
    stop();
    expect(followers.size).toBe(0);
  });
});
