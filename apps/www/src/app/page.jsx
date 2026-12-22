import WorkspacePreview from "./workspace-preview";

const github = "https://github.com/patheticGeek/ai-leash";
const release = `${github}/releases/latest`;

export const metadata = {
  alternates: { canonical: "/" },
};

const features = [
  { number: "01", title: "Put different agents on one job", description: "Pick Claude Code, GitHub Copilot, a local model or any ACP agent for each thread. An agent can even hand part of its work to sub-agents running on another one.", href: "/docs/features/threads/#choose-who-answers", link: "Choose your agents" },
  { number: "02", title: "A board that agents can run", description: "Plan by chatting with the project thread. Each task you start gets its own thread and git worktree, so work moves in parallel without colliding.", href: "/docs/features/project-board/", link: "Explore project boards" },
  { number: "03", title: "Threads that work together", description: "Drag any thread into the message box, or mention one with @, and your agent can read what happened there. Threads can message each other too, whichever agent each one runs.", href: "/docs/features/threads/#mention-a-thread", link: "Connect your threads" },
];

const details = [
  { title: "Follow the work, not the noise", description: "See what the agent is saying and doing right now. Earlier steps fold away, and a finished turn becomes one line you can open any time.", href: "/docs/features/threads/" },
  { title: "See it before it’s built", description: "Mockups run right in the reply, in a sandbox with no network access. Agents can answer with charts, tables and buttons too.", href: "/docs/features/threads/#html-previews" },
  { title: "Review it like a pull request", description: "Comment on lines in the diff or any file, then send everything as one review. The agent gets each comment with its exact place in the code.", href: "/docs/features/threads/#send-a-code-review" },
  { title: "Ask without interrupting", description: "Open a side thread to ask about the work while the agent carries on. It reads the main thread when it needs to, and closing it throws it away.", href: "/docs/features/threads/#side-threads" },
  { title: "Context that outlives the agent", description: "Memory, skills and saved commands belong to your project, so they’re still there when you switch to a different agent.", href: "/docs/features/context-and-memory/" },
  { title: "Know what you have left", description: "Claude Code and Copilot limits sit side by side, with spend by project. Hit a limit, and the thread can resume by itself after the reset.", href: "/docs/features/ui-shell/#usage" },
];

const included = [
  { label: "Images and files", href: "/docs/features/threads/#attach-images-and-files" },
  { label: "Git worktrees", href: "/docs/features/ui-shell/#worktree-and-branch" },
  { label: "Permission levels", href: "/docs/features/tools/#your-choices" },
  { label: "Sub-agents", href: "/docs/features/threads/#sub-agents" },
  { label: "Thread history", href: "/docs/features/thread-history/" },
  { label: "Files and editor", href: "/docs/features/editor/" },
  { label: "Terminals", href: "/docs/features/terminal/" },
  { label: "Actions", href: "/docs/features/actions/" },
  { label: "AGENTS.md and skills", href: "/docs/features/context-and-memory/" },
  { label: "Plans and to-do lists", href: "/docs/features/threads/#plans-and-to-do-lists" },
  { label: "Notifications", href: "/docs/features/notifications/" },
  { label: "Command palette", href: "/docs/features/ui-shell/#command-palette" },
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
          <p>One workspace for Claude Code, GitHub Copilot, local models and more. Put them on the same project, let them work together, and see what each one is doing.</p>
          <div className="hero-actions">
            <a className="button button-primary" href={release}>Download AI Leash <span aria-hidden="true">↗</span></a>
            <a className="button button-secondary" href="/docs/">Read the docs <span aria-hidden="true">→</span></a>
          </div>
          <div className="hero-meta"><span>LINUX, MACOS + WINDOWS</span><span>OPEN SOURCE</span><span>NO TELEMETRY</span><span>RUNS LOCAL MODELS</span></div>
        </section>

        <section className="preview-section" id="workspace" aria-label="The workspace">
          <div className="preview-caption"><span>THE WORK, IN VIEW</span><span>01 / WORKSPACE</span></div>
          <WorkspacePreview />
          <div className="preview-footnote"><span>A workspace built around the agent, not the other way around.</span><span className="demo-note">SCRIPTED DEMO <a href="/demo/">Open it full screen <span aria-hidden="true">↗</span></a></span><span className="shots-note">SAMPLE WORKSPACE</span></div>
        </section>

        <section className="manifesto">
          <div className="section-kicker">THE IDEA <span>↘</span></div>
          <div><h2>More agency for them.<br /><span>More visibility for you.</span></h2><p>Delegating work shouldn&apos;t mean handing over the wheel. AI Leash brings the conversation, the workspace, and the decisions that matter into one calm place.</p></div>
        </section>

        <section className="features" aria-label="What sets it apart">
          {features.map((feature) => (
            <article className="feature" key={feature.number}>
              <span className="feature-number">{feature.number} /</span>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
              <a href={feature.href}>{feature.link} <span aria-hidden="true">↗</span></a>
            </article>
          ))}
        </section>

        <section className="details" aria-labelledby="details-title">
          <div>
            <div className="section-kicker">DAY TO DAY <span>↘</span></div>
            <h2 id="details-title">Easy to follow.<br /><span>Easy to steer.</span></h2>
          </div>
          <div className="details-grid">
            {details.map(({ title, description, href }) => (
              <article className="detail" key={title}>
                <h3><a href={href}>{title}</a></h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="included" aria-labelledby="included-title">
          <h2 className="section-kicker" id="included-title">ALSO IN THE BOX</h2>
          <ul>
            {included.map(({ label, href }) => (
              <li key={label}><a href={href}>{label}</a></li>
            ))}
          </ul>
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
