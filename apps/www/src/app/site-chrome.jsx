// The header and footer of the hand-written pages: the landing page and
// /download. The docs have Nextra's.
export const github = "https://github.com/patheticGeek/ai-leash";

export function SiteHeader() {
  return (
    <header className="site-header">
      <a className="site-logo" href="/" aria-label="AI Leash home"><img src="/wordmark.svg" alt="AI Leash" /></a>
      <nav aria-label="Main navigation">
        <a href="/docs/">Docs</a>
        <a href={github}>GitHub <span aria-hidden="true">↗</span></a>
        <a className="header-download" href="/download/">Download</a>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer"><span>© AI Leash <span className="footer-separator">/</span> Built for work you can see.</span><div><a href="/docs/">Documentation</a><a href={github}>GitHub ↗</a></div></footer>
  );
}
