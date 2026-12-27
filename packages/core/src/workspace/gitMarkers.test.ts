import { describe, expect, it } from "vitest";
import type { ChangedFile, FileChange } from "../types/index.ts";
import { gitMarker, indexGitStatus } from "./gitMarkers.ts";

describe("gitMarker", () => {
  it("maps each change to its letter and tone", () => {
    const cases: [FileChange, string, string][] = [
      ["modified", "M", "warning"],
      ["added", "A", "success"],
      ["untracked", "U", "success"],
      ["deleted", "D", "error"],
      ["renamed", "R", "success"],
      ["conflicted", "C", "error"],
    ];
    for (const [change, letter, tone] of cases) {
      expect(gitMarker(change)).toMatchObject({ letter, tone });
    }
  });

  it("says when a change is staged, unless staging is what it is", () => {
    expect(gitMarker("modified", true).label).toBe("Modified (staged)");
    expect(gitMarker("modified").label).toBe("Modified");
    expect(gitMarker("added", true).label).toBe("Added");
  });
});

describe("indexGitStatus", () => {
  const files: ChangedFile[] = [
    { path: "src/app/main.ts", change: "modified" },
    { path: "gone.ts", change: "deleted" },
    { path: "new dir", change: "untracked", isDir: true },
    { path: "über/文件.md", change: "added", isStaged: true },
    { path: "target", isDir: true, isIgnored: true },
    { path: ".env", isIgnored: true },
  ];
  const index = indexGitStatus(files);
  const letter = (path: string) => index.marker(path)?.letter;

  it("finds a file's own change", () => {
    expect(letter("src/app/main.ts")).toBe("M");
    expect(letter("über/文件.md")).toBe("A");
    expect(index.marker("src/other.ts")).toBeNull();
    expect(index.marker(".env")).toBeNull();
  });

  it("treats files inside an untracked folder as untracked", () => {
    expect(letter("new dir/deep/a.txt")).toBe("U");
    expect(letter("new dir")).toBe("U");
  });

  it("marks every folder above a change in its strongest tone", () => {
    expect(index.folderTone("src")).toBe("warning");
    expect(index.folderTone("src/app")).toBe("warning");
    expect(index.folderTone("new dir")).toBe("success");
    expect(index.folderTone("über")).toBe("success");
    expect(index.folderTone("target")).toBeNull();
  });

  it("lets a stronger change win in a shared folder", () => {
    const mixed = indexGitStatus([
      { path: "a/new.ts", change: "added", isStaged: true },
      { path: "a/b/gone.ts", change: "deleted" },
      { path: "a/b/c/edit.ts", change: "modified" },
    ]);
    expect(mixed.folderTone("a")).toBe("error");
    expect(mixed.folderTone("a/b")).toBe("error");
    expect(mixed.folderTone("a/b/c")).toBe("warning");
  });

  it("greys out ignored paths and everything inside ignored folders", () => {
    expect(index.isIgnored("target")).toBe(true);
    expect(index.isIgnored("target/debug/app")).toBe(true);
    expect(index.isIgnored(".env")).toBe(true);
    expect(index.isIgnored(".env.example")).toBe(false);
    expect(index.isIgnored("targets")).toBe(false);
  });
});
