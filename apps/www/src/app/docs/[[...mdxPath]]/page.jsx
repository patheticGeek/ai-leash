import { generateStaticParamsFor, importPage } from "nextra/pages";
import { useMDXComponents as getMDXComponents } from "../../../../mdx-components";
import { siteDescription, socialImage } from "../../seo";

export async function generateStaticParams() {
  const pages = await generateStaticParamsFor("mdxPath")();
  return pages
    .filter(({ mdxPath }) => mdxPath[0] === "docs")
    .map(({ mdxPath }) => ({ mdxPath: mdxPath.slice(1) }));
}

export async function generateMetadata(props) {
  const params = await props.params;
  const { metadata } = await importPage(["docs", ...(params.mdxPath || [])]);
  const canonical = `/docs/${(params.mdxPath || []).join("/")}${params.mdxPath?.length ? "/" : ""}`;
  const pageTitle = metadata.title === "AI Leash" ? "Documentation" : metadata.title || "Documentation";
  const title = `${pageTitle} — AI Leash`;
  const description = metadata.description || siteDescription;
  return {
    ...metadata,
    title: pageTitle,
    alternates: { canonical },
    openGraph: {
      type: "website",
      siteName: "AI Leash",
      title,
      description,
      url: canonical,
      images: [socialImage],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/social.png"] },
  };
}

const Wrapper = getMDXComponents().wrapper;

export default async function Page(props) {
  const params = await props.params;
  const {
    default: MDXContent,
    toc,
    metadata,
    sourceCode,
  } = await importPage(["docs", ...(params.mdxPath || [])]);
  return (
    <Wrapper toc={toc} metadata={metadata} sourceCode={sourceCode}>
      <MDXContent {...props} params={params} />
    </Wrapper>
  );
}
