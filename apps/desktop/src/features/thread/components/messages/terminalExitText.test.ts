import { describe, expect, it } from "vitest";
import { terminalExitContent, terminalExitLabel } from "./terminalExitText";

describe("a terminal's exit line", () => {
  it("says how it ended", () => {
    const at = (status: string) =>
      terminalExitLabel(`Terminal \`t1\` (\`make\`): ${status}\n(no output)`);
    expect(at("exited with code 0")).toBe("Terminal finished ·");
    expect(at("exited")).toBe("Terminal finished ·");
    expect(at("exited with code 2")).toBe("Terminal failed ·");
    expect(at("stopped (exit code 143)")).toBe("Terminal stopped ·");
  });

  it("shows its output as code, fenced past any backticks in it", () => {
    expect(
      terminalExitContent(
        "Terminal `t1`: exited\nLast part of its output:\n---\nok ```x```",
      ),
    ).toBe(
      "Terminal `t1`: exited\n\nLast part of its output:\n\n````\nok ```x```\n````",
    );
    expect(terminalExitContent("Terminal `t1`: exited\n(no output)")).toBe(
      "Terminal `t1`: exited\n\n(no output)",
    );
  });
});
