import { generateStaticParamsFor, importPage } from "nextra/pages";
import { useMDXComponents as getMDXComponents } from "../../../../mdx-components";

export async function generateStaticParams() {
  const pages = await generateStaticParamsFor("mdxPath")();
  return pages
    .filter(({ mdxPath }) => mdxPath[0] === "docs")
    .map(({ mdxPath }) => ({ mdxPath: mdxPath.slice(1) }));
}

export async function generateMetadata(props) {
  const params = await props.params;
  const { metadata } = await importPage(["docs", ...(params.mdxPath || [])]);
  return metadata;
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
