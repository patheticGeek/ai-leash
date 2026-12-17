import { describe, expect, it } from "vitest";
import {
  codeBlockLanguageFor,
  isMarkdownFile,
  languageForFile,
} from "./codeLanguages";

const nameOf = (path: string) => languageForFile(path)?.name ?? null;

describe("languageForFile", () => {
  it("matches by extension", () => {
    expect(nameOf("/r/main.go")).toBe("Go");
    expect(nameOf("/r/App.java")).toBe("Java");
    expect(nameOf("/r/a.tsx")).toBe("TSX");
    expect(nameOf("/r/a.ts")).toBe("TypeScript");
    expect(nameOf("/r/a.py")).toBe("Python");
    expect(nameOf("/r/ci.yml")).toBe("YAML");
    expect(nameOf("/r/Cargo.toml")).toBe("TOML");
    expect(nameOf("C:\\r\\x.rb")).toBe("Ruby");
  });

  it("matches whole filenames", () => {
    expect(nameOf("/r/Dockerfile")).toBe("Dockerfile");
    expect(nameOf("/r/CMakeLists.txt")).toBe("CMake");
    expect(nameOf("/r/.gitignore")).toBe("Ignore file");
    expect(nameOf("/r/.dockerignore")).toBe("Ignore file");
    expect(nameOf("/r/.env")).toBe("dotenv");
    expect(nameOf("/r/.env.local")).toBe("dotenv");
    expect(nameOf("/home/u/.zshrc")).toBe("Shell");
  });

  it("knows the extras", () => {
    expect(nameOf("/r/App.svelte")).toBe("Svelte");
    expect(nameOf("/r/App.vue")).toBe("Vue");
    expect(nameOf("/r/main.tf")).toBe("HCL");
    expect(nameOf("/r/flake.nix")).toBe("Nix");
  });

  it("ignores the extension's case", () => {
    expect(nameOf("/r/README.MD")).toBe("Markdown");
    expect(isMarkdownFile("/r/notes.markdown")).toBe(true);
    expect(isMarkdownFile("/r/a.ts")).toBe(false);
  });

  it("is null for plain text", () => {
    expect(nameOf("/r/notes.txt")).toBeNull();
    expect(nameOf("/r/LICENSE")).toBeNull();
  });
});

describe("codeBlockLanguageFor", () => {
  it("maps onto CodeBlock's names, else the extension", () => {
    expect(codeBlockLanguageFor("/r/a.sh")).toBe("bash");
    expect(codeBlockLanguageFor("/r/a.cpp")).toBe("cpp");
    expect(codeBlockLanguageFor("/r/a.svelte")).toBe("html");
    expect(codeBlockLanguageFor("/r/a.thrift")).toBe("thrift");
    expect(codeBlockLanguageFor("/r/LICENSE")).toBe("plaintext");
  });
});
