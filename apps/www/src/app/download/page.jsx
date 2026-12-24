import { socialImage } from "../seo";
import { SiteFooter, SiteHeader } from "../site-chrome";
import Downloads from "./downloads";

const title = "Download AI Leash";
const description = "Get AI Leash for Linux, macOS or Windows, and its companion app for Android.";

export const metadata = {
  // Plain text: Nextra lists the page by it too.
  title: "Download",
  description,
  alternates: { canonical: "/download/" },
  openGraph: { type: "website", siteName: "AI Leash", title, description, url: "/download/", images: [socialImage] },
  twitter: { card: "summary_large_image", title, description, images: ["/social.png"] },
};

// `dark` is for Nextra's code blocks: this page is always dark, as the landing
// page is.
export default function DownloadPage() {
  return (
    <main className="landing download-page dark">
      <div className="landing-inner">
        <SiteHeader />
        <Downloads />
        <SiteFooter />
      </div>
    </main>
  );
}
