import { Readable, Writable } from "node:stream";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { createAgent } from "./agent.js";
import type { Engine } from "./engine.js";

/**
 * Serve `engine` as an ACP agent on stdin/stdout (newline-delimited JSON-RPC)
 * until the client hangs up. Logs go to stderr; stdout is the protocol.
 */
export async function runStdio(engine: Engine): Promise<void> {
  const stream = acp2.ndJsonStream(
    Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
  );
  const connection = createAgent(engine).connect(stream);
  try {
    await connection.closed;
  } finally {
    await engine.dispose?.();
  }
}
