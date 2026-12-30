import { networkInterfaces } from "node:os";
import nextra from "nextra";

const withNextra = nextra({});

// This computer's own addresses, to open the dev server from a phone on the
// same network: Next.js serves its dev resources to localhost only otherwise.
const ownAddresses = () =>
  Object.values(networkInterfaces())
    .flat()
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => a.address);

export default withNextra({
  output: "export",
  images: { unoptimized: true },
  trailingSlash: true,
  // It ships TypeScript source.
  transpilePackages: ["@ai-leash/core"],
  // Next.js 16 dev mode otherwise writes its own AGENTS.md/CLAUDE.md into
  // this directory on every `next dev` — noise we don't want committed,
  // and confusing sitting next to the repo's real, hand-written AGENTS.md.
  agentRules: false,
  // The exported site's host serves /demo/index.html at /demo/; the dev
  // server doesn't do that for public/ by itself.
  ...(process.env.NODE_ENV === "development" && {
    allowedDevOrigins: ownAddresses(),
    rewrites: async () => [{ source: "/demo/", destination: "/demo/index.html" }],
  }),
});
