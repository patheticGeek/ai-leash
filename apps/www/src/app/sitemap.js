import { generateStaticParamsFor } from "nextra/pages";
import { siteUrl } from "./seo";

export const dynamic = "force-static";

export default async function sitemap() {
  const pages = await generateStaticParamsFor("mdxPath")();
  return [
    { url: `${siteUrl}/` },
    { url: `${siteUrl}/download/` },
    ...pages
      .filter(({ mdxPath }) => mdxPath[0] === "docs")
      .map(({ mdxPath }) => ({ url: `${siteUrl}/${mdxPath.join("/")}/` })),
  ];
}
