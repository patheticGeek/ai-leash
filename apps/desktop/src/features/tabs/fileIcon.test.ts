import { FileCode, FileImage, FileText } from "lucide-react";
import { expect, it } from "vitest";
import { fileIcon } from "./fileIcon";

it("picks an icon by what the file is", () => {
  expect(fileIcon("/r/a.go")).toBe(FileCode);
  expect(fileIcon("/r/Dockerfile")).toBe(FileCode);
  expect(fileIcon("/r/README.md")).toBe(FileText);
  expect(fileIcon("/r/notes.txt")).toBe(FileText);
  expect(fileIcon("/r/doc.pdf")).toBe(FileText);
  expect(fileIcon("/r/shot.png")).toBe(FileImage);
  expect(fileIcon("/r/logo.svg")).toBe(FileImage);
});
