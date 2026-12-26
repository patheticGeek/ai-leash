import { beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../lib/queryClient";
import { followed } from "./followed";

const stop = vi.fn();
const follow = vi.fn(
  (
    _params: string,
    _set: (value: number) => void,
    _fail: (error: unknown) => void,
  ) => stop,
);
const topic = followed<string, number>({ key: (p) => ["told", p], follow });
const told = (params: string) =>
  queryClient.getQueryData(topic.query(params).queryKey);
const settled = () => new Promise<void>((resolve) => queueMicrotask(resolve));

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
});

it("follows once for all that show it, until none does", async () => {
  const releases = [topic.hold("a"), topic.hold("a"), topic.hold("b")];
  expect(follow.mock.calls.map(([params]) => params)).toEqual(["a", "b"]);
  follow.mock.calls[0][1](1);
  expect(told("a")).toEqual({ value: 1 });
  releases[0]();
  await settled();
  expect(stop).not.toHaveBeenCalled();
  // Another shows it at once, as on a switch between threads.
  releases[1]();
  const release = topic.hold("a");
  await settled();
  expect(stop).not.toHaveBeenCalled();
  release();
  await settled();
  expect(stop).toHaveBeenCalledTimes(1);
  // What was told stays for the next.
  expect(told("a")).toEqual({ value: 1 });
  releases[2]();
});

it("asks again when it couldn't be told", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const release = topic.hold("a");
  const error = new Error("gone");
  follow.mock.calls[0][2](error);
  expect(told("a")).toEqual({ error });
  topic.retry("a");
  expect(told("a")).toEqual({});
  follow.mock.calls[1][1](2);
  expect(told("a")).toEqual({ value: 2 });
  release();
});
