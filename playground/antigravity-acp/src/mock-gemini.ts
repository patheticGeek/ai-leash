// A stand-in for the Gemini API: agy's real harness talks to it through the
// documented GOOGLE_GEMINI_BASE_URL. Replies are scripted, requests are kept.
import http from "node:http";

export type Part = Record<string, unknown>;
export type Reply =
  | Part[]
  | { status: number; body: unknown }
  | { slowText: string[]; ms: number };
export interface ModelRequest {
  url: string;
  body: any;
}

export async function startMock(script: (req: ModelRequest) => Reply) {
  const requests: ModelRequest[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const r = { url: req.url ?? "", body };
    requests.push(r);
    if (!/generateContent/i.test(r.url)) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify(
          /countTokens/.test(r.url) ? { totalTokens: 1000 } : { models: [] },
        ),
      );
    }
    const reply = script(r);
    if ("status" in reply) {
      res.writeHead(reply.status as number, {
        "content-type": "application/json",
      });
      return res.end(JSON.stringify(reply.body));
    }
    const chunk = (parts: Part[], finish?: string) => ({
      candidates: [
        {
          index: 0,
          content: { role: "model", parts },
          ...(finish ? { finishReason: finish } : {}),
        },
      ],
      usageMetadata: {
        promptTokenCount: 1200,
        cachedContentTokenCount: 200,
        candidatesTokenCount: 34,
        thoughtsTokenCount: 10,
        totalTokenCount: 1244,
      },
      modelVersion: "mock",
      responseId: `r${requests.length}`,
    });
    const slow = "slowText" in reply ? (reply as any) : null;
    if (!/stream/i.test(r.url)) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify(
          chunk(
            slow ? [{ text: slow.slowText.join("") }] : (reply as Part[]),
            "STOP",
          ),
        ),
      );
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (o: unknown) =>
      res.write(`data: ${JSON.stringify(o)}\r\n\r\n`);
    if (slow) {
      for (const t of slow.slowText) {
        if (res.destroyed) return;
        send(chunk([{ text: t }]));
        await new Promise((f) => setTimeout(f, slow.ms));
      }
      send(chunk([{ text: "" }], "STOP"));
    } else
      for (const [i, p] of (reply as Part[]).entries())
        send(
          chunk([p], i === (reply as Part[]).length - 1 ? "STOP" : undefined),
        );
    res.end();
  });
  await new Promise<void>((f) => server.listen(0, "127.0.0.1", f));
  const port = (server.address() as any).port;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
