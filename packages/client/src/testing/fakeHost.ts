import { createHostClient, type HostClient } from "@ai-leash/core/host";
import type { HostError, HostMethods, HostTopics } from "@ai-leash/core/types";

type Method = keyof HostMethods;
type Topic = keyof HostTopics;

/** What a fake host answers, by method. */
export type FakeAnswers = {
  [M in Method]?: (
    params: HostMethods[M]["params"],
  ) => HostMethods[M]["result"] | Promise<HostMethods[M]["result"]>;
};

/** Everything that follows a topic with these params. */
export interface FakeFollowers<T extends Topic> {
  /** How many there are. */
  count: () => number;
  /** Tells them the topic anew. */
  start: (state: HostTopics[T]["state"]) => void;
  tell: (...events: HostTopics[T]["event"][]) => void;
  /** Stops telling them. */
  end: (error: HostError) => void;
}

export interface FakeHost extends HostClient<HostMethods, HostTopics> {
  /** Change it at any time: the next request reads it. What isn't there is
   * refused, as by a host that's too old for it. */
  answers: FakeAnswers;
  /** What was asked for by one method, in order. */
  askedFor: <M extends Method>(method: M) => HostMethods[M]["params"][];
  /** How often a topic was asked for, whatever its params. */
  timesFollowed: (topic: Topic) => number;
  followers: <T extends Topic>(
    topic: T,
    params: HostTopics[T]["params"],
  ) => FakeFollowers<T>;
}

/** A host in memory. It says only what the test has it say. */
export function createFakeHost(answers: FakeAnswers = {}): FakeHost {
  type Handlers = {
    onState: (state: unknown) => void;
    onEvents: (events: unknown[]) => void;
    onError: (error: unknown) => void;
  };
  const asked: { method: string; params: object }[] = [];
  const followed: string[] = [];
  const following = new Map<Handlers, string>();
  const keyOf = (topic: string, params: object) =>
    `${topic} ${JSON.stringify(params)}`;

  const client = createHostClient({
    async request(method, params) {
      asked.push({ method, params });
      const answer = host.answers[method as Method] as
        | ((params: object) => unknown)
        | undefined;
      if (!answer) {
        const message = `The fake host has no answer to ${method}.`;
        throw { code: "unknown_method", message } satisfies HostError;
      }
      return answer(params);
    },
    subscribe(topic, params, handlers) {
      followed.push(topic);
      following.set(handlers, keyOf(topic, params));
      return () => following.delete(handlers);
    },
  });

  const host: FakeHost = {
    ...client,
    answers,
    askedFor: <M extends Method>(method: M) =>
      asked
        .filter((a) => a.method === method)
        .map((a) => a.params as HostMethods[M]["params"]),
    timesFollowed: (topic) => followed.filter((t) => t === topic).length,
    followers: (topic, params) => {
      const all = () =>
        [...following].flatMap(([handlers, key]) =>
          key === keyOf(topic, params) ? [handlers] : [],
        );
      return {
        count: () => all().length,
        start: (state) => {
          for (const { onState } of all()) onState(state);
        },
        tell: (...events) => {
          for (const { onEvents } of all()) onEvents(events);
        },
        end: (error) => {
          for (const handlers of all()) {
            following.delete(handlers);
            handlers.onError(error);
          }
        },
      };
    },
  };
  return host;
}
