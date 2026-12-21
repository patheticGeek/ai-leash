const github = "https://github.com/patheticGeek/ai-leash";
const release = `${github}/releases/latest`;

export const metadata = {
  alternates: { canonical: "/" },
};

function WorkspacePreview() {
  return (
    <div className="laptop">
      <input className="carousel-input" type="radio" name="workspace-view" id="show-thread" defaultChecked aria-label="Show agent thread" />
      <input className="carousel-input" type="radio" name="workspace-view" id="show-board" aria-label="Show project board" />
      <input className="carousel-input" type="radio" name="workspace-view" id="show-sidethread" aria-label="Show side thread" />
      <input className="carousel-input" type="radio" name="workspace-view" id="show-commands" aria-label="Show command palette" />
      <input className="carousel-input" type="radio" name="workspace-view" id="show-rate-limit" aria-label="Show automatic resume" />
      <div className="laptop-screen">
        <img
          className="thread-shot"
          src="/workspace.webp"
          alt="AI Leash showing an active agent thread, a running sub-agent and test command, and the project diff"
          width={2160}
          height={1215}
        />
        <img
          className="board-shot"
          src="/board.webp"
          alt="AI Leash project board alongside a project thread exchanging messages with two task threads"
          width={2160}
          height={1215}
        />
        <img
          className="sidethread-shot"
          src="/sidethread.webp"
          alt="A working agent thread with selected text and controls to quote it into a side thread"
          width={2160}
          height={1215}
        />
        <img
          className="commands-shot"
          src="/commands.webp"
          alt="The command palette listing commands and their keyboard shortcuts"
          width={2160}
          height={1215}
        />
        <img
          className="rate-limit-shot"
          src="/rate-limit.webp"
          alt="An agent thread with automatic resume armed after a usage limit"
          width={2160}
          height={1215}
        />
      </div>
      <div className="laptop-base" aria-hidden="true" />
      <div className="carousel-controls" role="group" aria-label="Choose a workspace view">
        <label htmlFor="show-thread">01 <span>Agent thread</span></label>
        <label htmlFor="show-board">02 <span>Project board</span></label>
        <label htmlFor="show-sidethread">03 <span>Side thread</span></label>
        <label htmlFor="show-commands">04 <span>Commands</span></label>
        <label htmlFor="show-rate-limit">05 <span>Auto resume</span></label>
      </div>
    </div>
  );
}

const features = [
  { number: "01", title: "Bring your agent", description: "Use the native agent with your model provider, or connect an ACP agent like Claude Code or GitHub Copilot CLI.", href: "/docs/features/threads/", link: "Explore threads" },
  { number: "02", title: "See the work happen", description: "Follow tool calls in the thread, inspect the files, and approve destructive operations before they run.", href: "/docs/features/tools/", link: "Explore tools & permissions" },
  { number: "03", title: "Give work room to grow", description: "Plan on a project board, delegate to sub-agents, and give tasks their own threads and git worktrees.", href: "/docs/features/", link: "Explore the features" },
];

export default function Home() {
  return (
    <main className="landing">
      <div className="landing-inner">
        <header className="site-header">
          <a className="site-logo" href="/" aria-label="AI Leash home"><img src="/wordmark.svg" alt="AI Leash" /></a>
          <nav aria-label="Main navigation">
            <a href="/docs/">Docs</a>
            <a href={github}>GitHub <span aria-hidden="true">↗</span></a>
            <a className="header-download" href={release}>Download <span aria-hidden="true">↗</span></a>
          </nav>
        </header>

        <section className="hero">
          <div className="eyebrow"><span className="eyebrow-line" /> A DESKTOP AGENTIC HARNESS</div>
          <h1>Give agents room.<br /><span>Keep the leash.</span></h1>
          <p>AI Leash is a workspace for agent work. Bring your agent, see what it&apos;s doing, and stay in control from first prompt to finished work.</p>
          <div className="hero-actions">
            <a className="button button-primary" href={release}>Download AI Leash <span aria-hidden="true">↗</span></a>
            <a className="button button-secondary" href="/docs/">Read the docs <span aria-hidden="true">→</span></a>
          </div>
          <div className="hero-meta"><span>LINUX + MACOS</span><span>OPEN SOURCE</span><span>NO TELEMETRY</span></div>
        </section>

        <section className="preview-section" id="workspace" aria-label="The workspace">
          <div className="preview-caption"><span>THE WORK, IN VIEW</span><span>01 / WORKSPACE</span></div>
          <WorkspacePreview />
          <div className="preview-footnote"><span>A workspace built around the agent, not the other way around.</span><span>SAMPLE WORKSPACE</span></div>
        </section>

        <section className="manifesto">
          <div className="section-kicker">THE IDEA <span>↘</span></div>
          <div><h2>More agency for them.<br /><span>More visibility for you.</span></h2><p>Delegating work shouldn&apos;t mean handing over the wheel. AI Leash brings the conversation, the workspace, and the decisions that matter into one calm place.</p></div>
        </section>

        <section className="features" aria-label="What you can do">
          {features.map((feature) => (
            <article className="feature" key={feature.number}>
              <span className="feature-number">{feature.number} /</span>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
              <a href={feature.href}>{feature.link} <span aria-hidden="true">↗</span></a>
            </article>
          ))}
        </section>

        <section className="bottom-cta">
          <div><div className="section-kicker">YOUR WORKSPACE, YOUR RULES</div><h2>Ready when you are.</h2><p>Small, native, and built to keep you in the loop.</p></div>
          <a className="button button-primary" href={release}>Get AI Leash <span aria-hidden="true">↗</span></a>
        </section>
        <footer className="site-footer"><span>© AI Leash <span className="footer-separator">/</span> Built for work you can see.</span><div><a href="/docs/">Documentation</a><a href={github}>GitHub ↗</a></div></footer>
      </div>
    </main>
  );
}
