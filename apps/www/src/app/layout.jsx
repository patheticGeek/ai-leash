import { Head } from "nextra/components";
import "nextra-theme-docs/style.css";
import "./site.css";

export const metadata = {
  title: {
    template: "%s — AI Leash",
    default: "AI Leash — an agentic harness",
  },
  description: "A desktop harness for agent work. Bring your agent, see what it does, and stay in control.",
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
