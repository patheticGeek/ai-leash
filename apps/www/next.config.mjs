import nextra from "nextra";

const withNextra = nextra({});

export default withNextra({
  output: "export",
  images: { unoptimized: true },
  trailingSlash: true,
  // Next.js 16 dev mode otherwise writes its own AGENTS.md/CLAUDE.md into
  // this directory on every `next dev` — noise we don't want committed,
  // and confusing sitting next to the repo's real, hand-written AGENTS.md.
  agentRules: false,
  // The exported site's host serves /demo/index.html at /demo/; the dev
  // server doesn't do that for public/ by itself.
  ...(process.env.NODE_ENV === "development" && {
    rewrites: async () => [{ source: "/demo/", destination: "/demo/index.html" }],
  }),
});
