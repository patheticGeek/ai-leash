// Minimal stdio MCP server, standing in for AI Leash's own bridge.
import readline from "node:readline";

readline.createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const r =
    m.method === "initialize"
      ? {
          protocolVersion: m.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "ai-leash", version: "0" },
          instructions: "MARKER_MCP_INSTRUCTIONS",
        }
      : m.method === "tools/list"
        ? {
            tools: [
              {
                name: "spawn_sub_agent",
                description: "MARKER_MCP_TOOL",
                inputSchema: {
                  type: "object",
                  properties: { task: { type: "string" } },
                },
              },
            ],
          }
        : m.method === "tools/call"
          ? {
              content: [
                {
                  type: "text",
                  text: `MCP_RESULT ${JSON.stringify(m.params.arguments)}`,
                },
              ],
            }
          : {};
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: r })}\n`,
  );
});
