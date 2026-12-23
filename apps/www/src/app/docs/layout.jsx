import { Footer, Layout, Navbar } from "nextra-theme-docs";
import { getPageMap } from "nextra/page-map";

export default async function DocsLayout({ children }) {
  const pageMap = await getPageMap();
  return (
    <Layout
      navbar={
        <Navbar
          logo={
            <>
              <img className="docs-logo docs-logo-light" src="/wordmark-light.svg" alt="AI Leash home" height={20} />
              <img className="docs-logo docs-logo-dark" src="/wordmark.svg" alt="AI Leash home" height={20} />
            </>
          }
          projectLink="https://github.com/patheticGeek/ai-leash"
        />
      }
      footer={<Footer>AI Leash. Built for work you can see.</Footer>}
      editLink="Edit this page on GitHub"
      docsRepositoryBase="https://github.com/patheticGeek/ai-leash/blob/master"
      sidebar={{ defaultMenuCollapseLevel: 1 }}
      pageMap={pageMap}
    >
      {children}
    </Layout>
  );
}
