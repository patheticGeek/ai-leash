import { expect, it } from "vitest";
import type { AppRelease } from "./releases.ts";
import {
  isCheckDue,
  isUpToDate,
  recordCheck,
  type UpdateCheck,
  updateNotice,
} from "./updates.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-24T12:00:00Z");

const release = (version: string, daysAgo: number | null): AppRelease => ({
  version,
  publishedAt:
    daysAgo === null ? null : new Date(NOW - daysAgo * DAY).toISOString(),
  assets: [],
});

const checked = (newer: AppRelease[], daysAgo = 0): UpdateCheck => ({
  version: "0.2.2",
  checkedAt: NOW - daysAgo * DAY,
  newer,
});

const level = (newer: AppRelease[]) =>
  updateNotice(checked(newer), "0.2.2", NOW)?.level;

it("checks the first time, after an update, then once a day", () => {
  expect(isCheckDue(null, "0.2.2", NOW)).toBe(true);
  expect(isCheckDue(checked([], 0.5), "0.2.2", NOW)).toBe(false);
  expect(isCheckDue(checked([], 1), "0.2.2", NOW)).toBe(true);
  expect(isCheckDue(checked([], 0.5), "0.2.3", NOW)).toBe(true);
});

it("keeps the newer releases it saw before, for this version only", () => {
  const first = recordCheck(
    null,
    "0.2.2",
    [release("0.2.3", 20), release("0.2.2", 30), release("0.2.1", 40)],
    NOW - DAY,
  );
  expect(first.newer.map((r) => r.version)).toEqual(["0.2.3"]);
  // 0.2.3 fell off GitHub's list since.
  const second = recordCheck(first, "0.2.2", [release("0.2.4", 1)], NOW);
  expect(second.newer.map((r) => r.version)).toEqual(["0.2.3", "0.2.4"]);
  expect(second.checkedAt).toBe(NOW);
  const updated = recordCheck(second, "0.2.4", [release("0.2.4", 1)], NOW);
  expect(updated.newer).toEqual([]);
});

it("is quiet when up to date", () => {
  expect(updateNotice(checked([]), "0.2.2", NOW)).toBeNull();
  expect(updateNotice(null, "0.2.2", NOW)).toBeNull();
});

it("shows a banner two versions or a week behind", () => {
  expect(level([release("0.2.3", 3)])).toBe("none");
  expect(level([release("0.2.3", 3), release("0.2.4", 1)])).toBe("banner");
  expect(level([release("0.2.3", 8)])).toBe("banner");
});

it("counts from when the first newer version came out", () => {
  // The newest is a day old, but updates have been out for 15 days.
  const notice = updateNotice(
    checked([release("0.2.3", 15), release("0.2.4", 1)]),
    "0.2.2",
    NOW,
  );
  expect(notice).toMatchObject({
    level: "reminder",
    behind: 2,
    newest: { version: "0.2.4" },
    outSince: NOW - 15 * DAY,
    daysLeft: 6,
  });
});

it("reminds after two weeks and is required after three", () => {
  expect(level([release("0.2.3", 14)])).toBe("banner");
  expect(level([release("0.2.3", 14.5)])).toBe("reminder");
  expect(level([release("0.2.3", 21)])).toBe("reminder");
  expect(level([release("0.2.3", 21.5)])).toBe("required");
});

it("never has less than a day left", () => {
  const notice = updateNotice(checked([release("0.2.3", 20.9)]), "0.2.2", NOW);
  expect(notice?.daysLeft).toBe(1);
});

it("doesn't trust a check from more than a week ago", () => {
  const old = [release("0.2.3", 30)];
  expect(updateNotice(checked(old, 7), "0.2.2", NOW)?.level).toBe("required");
  expect(updateNotice(checked(old, 7.5), "0.2.2", NOW)).toBeNull();
});

it("ignores a check made for another version", () => {
  const check = checked([release("0.2.3", 30)]);
  expect(updateNotice(check, "0.2.3", NOW)).toBeNull();
});

it("counts versions without a date, but not their time", () => {
  const notice = updateNotice(
    checked([release("0.2.3", null), release("0.2.4", null)]),
    "0.2.2",
    NOW,
  );
  expect(notice).toMatchObject({ level: "banner", outSince: null });
});

it("is up to date only from a recent check for this version", () => {
  expect(isUpToDate(checked([]), "0.2.2", NOW)).toBe(true);
  expect(isUpToDate(checked([release("0.2.3", 1)]), "0.2.2", NOW)).toBe(false);
  expect(isUpToDate(checked([], 8), "0.2.2", NOW)).toBe(false);
  expect(isUpToDate(checked([]), "0.2.3", NOW)).toBe(false);
  expect(isUpToDate(null, "0.2.2", NOW)).toBe(false);
});
