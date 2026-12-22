import { Head } from "nextra/components";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/jetbrains-mono";
import "nextra-theme-docs/style.css";
import { siteDescription, siteTitle, siteUrl, socialImage } from "./seo";
import "./site.css";

export const metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    template: "%s — AI Leash",
    default: siteTitle,
  },
  description: siteDescription,
  openGraph: {
    type: "website",
    siteName: "AI Leash",
    title: siteTitle,
    description: siteDescription,
    url: "/",
    images: [socialImage],
  },
  twitter: {
    card: "summary_large_image",
    title: siteTitle,
    description: siteDescription,
    images: ["/social.png"],
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <Head
        color={{ hue: 30, saturation: 8, lightness: { light: 35, dark: 65 } }}
        backgroundColor={{ light: "#fafaf9", dark: "#0f0f10" }}
      />
      <body>{children}</body>
    </html>
  );
}
