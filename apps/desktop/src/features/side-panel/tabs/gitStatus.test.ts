import { describe, expect, it } from "vitest";
import type { GitFileStatus, GitStatus } from "../../../lib/tauriApi";
import { gitMarker, indexGitStatus, isWithin } from "./gitStatus";

function file(
  path: string,
  change: GitFileStatus["change"],
  extra: Partial<GitFileStatus> = {},
): GitFileStatus {
  return {
    path,
    change,
    isStaged: false,
    isDir: false,
    origPath: null,
    ...extra,
  };
}

describe("gitMarker", () => {
  it("maps each change to its letter and tone", () => {
    const cases: [GitFileStatus["change"], string, string][] = [
      ["modified", "M", "warning"],
      ["added", "A", "success"],
      ["untracked", "U", "success"],
      ["deleted", "D", "error"],
      ["renamed", "R", "success"],
      ["conflicted", "C", "error"],
    ];
    for (const [change, letter, tone] of cases) {
      expect(gitMarker({ change, isStaged: false })).toMatchObject({
        letter,
        tone,
      });
    }
  });

  it("says when a change is staged, unless staging is what it is", () => {
    expect(gitMarker({ change: "modified", isStaged: true }).label).toBe(
      "Modified (staged)",
    );
    expect(gitMarker({ change: "modified", isStaged: false }).label).toBe(
      "Modified",
    );
    expect(gitMarker({ change: "added", isStaged: true }).label).toBe("Added");
  });
});

describe("indexGitStatus", () => {
  const status: GitStatus = {
    files: [
      file("/r/src/app/main.ts", "modified"),
      file("/r/gone.ts", "deleted"),
      file("/r/new dir", "untracked", { isDir: true }),
      file("/r/über/文件.md", "added", { isStaged: true }),
    ],
    ignored: [
      { path: "/r/target", isDir: true },
      { path: "/r/.env", isDir: false },
    ],
  };
  const index = indexGitStatus(status);

  it("finds a file's own change", () => {
    expect(index.fileStatus("/r/src/app/main.ts")?.change).toBe("modified");
    expect(index.fileStatus("/r/über/文件.md")?.change).toBe("added");
    expect(index.fileStatus("/r/src/other.ts")).toBeNull();
  });

  it("treats files inside an untracked folder as untracked", () => {
    expect(index.fileStatus("/r/new dir/deep/a.txt")?.change).toBe("untracked");
    expect(index.fileStatus("/r/new dir")?.change).toBe("untracked");
  });

  it("marks every folder above a change in its strongest tone", () => {
    expect(index.folderTone("/r/src")).toBe("warning");
    expect(index.folderTone("/r/src/app")).toBe("warning");
    expect(index.folderTone("/r/new dir")).toBe("success");
    expect(index.folderTone("/r/über")).toBe("success");
    expect(index.folderTone("/r/target")).toBeNull();
  });

  it("lets a stronger change win in a shared folder", () => {
    const mixed = indexGitStatus({
      files: [
        {
          path: "/r/a/new.ts",
          change: "added",
          isStaged: true,
          isDir: false,
          origPath: null,
        },
        {
          path: "/r/a/b/gone.ts",
          change: "deleted",
          isStaged: false,
          isDir: false,
          origPath: null,
        },
        {
          path: "/r/a/b/c/edit.ts",
          change: "modified",
          isStaged: false,
          isDir: false,
          origPath: null,
        },
      ],
      ignored: [],
    });
    expect(mixed.folderTone("/r/a")).toBe("error");
    expect(mixed.folderTone("/r/a/b")).toBe("error");
    expect(mixed.folderTone("/r/a/b/c")).toBe("warning");
  });

  it("greys out ignored paths and everything inside ignored folders", () => {
    expect(index.isIgnored("/r/target")).toBe(true);
    expect(index.isIgnored("/r/target/debug/app")).toBe(true);
    expect(index.isIgnored("/r/.env")).toBe(true);
    expect(index.isIgnored("/r/.env.example")).toBe(false);
    expect(index.isIgnored("/r/targets")).toBe(false);
  });

  it("shows nothing outside a git repo", () => {
    const none = indexGitStatus(null);
    expect(none.fileStatus("/r/a")).toBeNull();
    expect(none.folderTone("/r")).toBeNull();
    expect(none.isIgnored("/r/a")).toBe(false);
  });
});

describe("isWithin", () => {
  it("matches the root and paths under it only", () => {
    expect(isWithin("/r", "/r")).toBe(true);
    expect(isWithin("/r/a/b", "/r")).toBe(true);
    expect(isWithin("/rest", "/r")).toBe(false);
  });
});
