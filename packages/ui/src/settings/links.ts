import { FolderGit2, Globe } from "lucide-react";

/** Where AI Leash lives, for the desktop's About and the phone's Settings. */
export const ABOUT_LINKS = [
  {
    title: "Source code",
    icon: FolderGit2,
    description: "github.com/patheticGeek/ai-leash",
    url: "https://github.com/patheticGeek/ai-leash",
  },
  {
    title: "Website",
    icon: Globe,
    description: "patheticgeek.dev",
    url: "https://patheticgeek.dev",
  },
] as const;
