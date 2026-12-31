// What's in the demo's threads, by the ids `demo-host.json` lists them with.
// Made up, as all of the demo: never real names, paths or addresses.

import type { ScriptEvent } from "@ai-leash/core/demo";
import type { Attachment, ThreadItem } from "@ai-leash/core/types";
import { MUG_JPG } from "./demoMedia";

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;

/** An item without its id: that's its place. `at` is seconds from when the
 * demo began. */
export type DemoItem = WithoutId<ThreadItem>;

export interface DemoThread {
  items: DemoItem[];
  /** The turn that runs, as it goes on while one looks. */
  live?: ScriptEvent[];
  /** What it says once that has ended well. */
  closing?: string;
  /** The first ones run, as many as the thread's row counts. */
  subAgents?: {
    id: string;
    description: string;
    at: number;
    model: string;
    effort?: string;
  }[];
  sideThreads?: { id: string; title: string; at: number }[];
  needsCleanup?: boolean;
  /** Background terminals that run, as many as the thread's row counts.
   * `startedBy`: one of its sub-agents, or else the thread itself. */
  terminals?: { id: string; name: string; at: number; startedBy?: string }[];
}

/** Those that are done, which the script doesn't tell of. */
export const DONE_THREADS = [
  {
    id: "demo-dark",
    title: "Add a dark theme",
    projectId: "demo-studio",
    at: -259_600,
  },
];

/** The picture that's attached in one of the threads, and its bytes. */
export const DEMO_PHOTO: Attachment = {
  id: "demo-photo",
  kind: "image",
  name: "product-photo.jpg",
  mime: "image/jpeg",
  size: atob(MUG_JPG).length,
  width: 320,
  height: 240,
  path: "/data/attachments/demo-photo/product-photo.jpg",
};
export const DEMO_PHOTO_BASE64 = MUG_JPG;

const MINUTE = 60;
const HOUR = 60 * MINUTE;

const user = (at: number, text: string, turnSeconds?: number): DemoItem => ({
  type: "user",
  at,
  text,
  ...(turnSeconds ? { turnSeconds } : {}),
});
const thinking = (at: number, text: string): DemoItem => ({
  type: "thinking",
  at,
  text,
});
const reply = (at: number, text: string): DemoItem => ({
  type: "reply",
  at,
  text,
});

let calls = 0;
const callOf = (name: string, args: Record<string, unknown>) => ({
  callId: `demo-call-${calls++}`,
  name,
  arguments: args,
});
const tool = (
  at: number,
  name: string,
  args: Record<string, unknown>,
  result: string,
): DemoItem => ({ type: "tool", at, call: callOf(name, args), result });

/** The same, seen as it happens. */
function toolStep(
  name: string,
  args: Record<string, unknown>,
  result: string,
): ScriptEvent[] {
  const call = callOf(name, args);
  return [
    { type: "tool_call", payload: call },
    { type: "tool_result", payload: { callId: call.callId, result } },
  ];
}

/** A reply, a few words at a time. */
export function replyStep(text: string): ScriptEvent[] {
  const parts = text.match(/(?:\S+\s*){1,6}/g) ?? [text];
  return [
    { type: "message_break", payload: null },
    ...parts.map((payload) => ({ type: "chunk" as const, payload })),
  ];
}

const CHECKOUT: DemoThread = {
  items: [
    {
      ...user(-2 * HOUR, "The checkout page feels slow. Find out why.", 74),
      attachments: [DEMO_PHOTO],
    } as DemoItem,
    thinking(-2 * HOUR + 4, "Measure first, then look at what's loaded."),
    tool(
      -2 * HOUR + 10,
      "run_shell_command",
      { command: "pnpm build && pnpm measure checkout" },
      "first paint   1.9 s\ninteractive   4.2 s\nimages        3.1 MB",
    ),
    tool(
      -2 * HOUR + 30,
      "grep",
      { pattern: "<img" },
      "src/checkout/Summary.tsx:18\nsrc/checkout/Item.tsx:9",
    ),
    tool(
      -2 * HOUR + 40,
      "read_file",
      { path: "src/checkout/Item.tsx" },
      "export function Item({ product }: ItemProps) {\n  return <img src={product.photo} />;\n}",
    ),
    reply(
      -2 * HOUR + 74,
      `Most of the wait is images: the page loads each product photo at its full size.

\`\`\`ui
{
  "type": "stats",
  "items": [
    { "label": "Interactive", "value": "4.2 s", "tone": "error" },
    { "label": "Images", "value": "3.1 MB", "tone": "warning" },
    { "label": "Script", "value": "212 KB" }
  ]
}
\`\`\`

Two things would help:

1. **Smaller photos.** They're shown at 96 px and loaded at 2400 px.
2. **Later photos.** Those under the fold can wait.`,
    ),
    user(-90 * MINUTE, "Do the second one first, it's the smaller change.", 41),
    tool(
      -90 * MINUTE + 9,
      "edit_file",
      { path: "src/checkout/Item.tsx" },
      '-  return <img src={product.photo} />;\n+  return <img src={product.photo} loading="lazy" decoding="async" />;',
    ),
    tool(
      -90 * MINUTE + 20,
      "run_shell_command",
      { command: "pnpm test checkout" },
      "14 passed (2.1s)",
    ),
    reply(
      -90 * MINUTE + 41,
      `Photos under the fold now load as you scroll to them:

\`\`\`tsx
export function Item({ product }: ItemProps) {
  return <img src={product.photo} alt={product.name} loading="lazy" decoding="async" width={96} height={96} />;
}
\`\`\`

The page is interactive after **2.6 s** instead of 4.2 s.`,
    ),
    {
      ...user(
        -12 * MINUTE,
        "Good, it's running in @terminal:demo-server. What would the smaller photos save?",
        80,
      ),
      terminals: [{ handle: "demo-server", title: "Dev server" }],
    } as DemoItem,
    tool(
      -12 * MINUTE + 8,
      "run_shell_command",
      { command: "pnpm measure photos --widths 96,192,2400" },
      "96    0.09 MB\n192   0.24 MB\n2400  3.10 MB",
    ),
    reply(
      -640,
      `Nearly all of it. For the twelve photos on the page:

| Width | Size | Sharp on a phone |
| --- | --- | --- |
| 2400 px (now) | 3.10 MB | yes |
| 192 px | 0.24 MB | yes |
| 96 px | 0.09 MB | no |

I'd make **192 px** copies when the site is built.`,
    ),
    user(
      -95,
      "Do that. Have someone check the cart and the receipt too, they show the same photos.",
    ),
    {
      type: "tool",
      at: -88,
      call: {
        callId: "demo-spawn",
        name: "spawn_sub_agent",
        arguments: {
          jobs: [
            {
              description: "Check the cart's photos",
              prompt:
                "Find where the cart shows product photos and at which size.",
            },
            {
              description: "Check the receipt's photos",
              prompt:
                "Find where the receipt shows product photos and at which size.",
            },
          ],
        },
      },
      result: "Started 2 sub-agents.",
      subAgents: [
        { threadId: "demo-cart", description: "Check the cart's photos" },
        { threadId: "demo-receipt", description: "Check the receipt's photos" },
      ],
    },
    tool(
      -70,
      "read_file",
      { path: "scripts/build.ts" },
      'await build({ entry: "src/main.tsx", outDir: "dist" });',
    ),
  ],
  live: [
    ...toolStep(
      "edit_file",
      { path: "scripts/build.ts" },
      '+import { resizePhotos } from "./photos";\n+await resizePhotos({ width: 192 });',
    ),
    ...replyStep(
      "The build makes the copies now. [Item.tsx](src/checkout/Item.tsx#L10-L18) still asks for the full photo, so that's next.",
    ),
    ...toolStep(
      "edit_file",
      { path: "src/checkout/Item.tsx" },
      "-  src={product.photo}\n+  src={product.photo192}",
    ),
    ...toolStep(
      "run_shell_command",
      { command: "pnpm typecheck" },
      "No errors.",
    ),
  ],
  closing:
    "The checkout page loads **0.24 MB** of photos instead of 3.1 MB, and is interactive after **1.4 s**.",
  subAgents: [
    {
      id: "demo-cart",
      description: "Check the cart's photos",
      at: -88,
      model: "opus",
      effort: "high",
    },
    {
      id: "demo-receipt",
      description: "Check the receipt's photos",
      at: -87,
      model: "sonnet",
      effort: "medium",
    },
    {
      id: "demo-measure",
      description: "Look for a way to measure pages",
      at: -2 * HOUR,
      model: "haiku",
    },
  ],
  sideThreads: [
    {
      id: "demo-aside",
      title: "What does decoding=async do?",
      at: -80 * MINUTE,
    },
  ],
  terminals: [
    {
      id: "demo-server",
      name: "Dev server",
      at: -80,
      startedBy: "demo-cart",
    },
  ],
};

export const DEMO_THREADS: Record<string, DemoThread> = {
  "demo-checkout": CHECKOUT,
  "demo-search": {
    items: [
      user(-1600, "I want to search the gallery by colour and by name.", 95),
      tool(
        -1580,
        "read_file",
        { path: "src/gallery/Gallery.tsx" },
        "export function Gallery({ photos }: GalleryProps) { … }",
      ),
      reply(
        -1500,
        `The gallery has each photo's name, but not its colour. I'd start with the name, then add colours when photos are uploaded.

- Search as you type, without a button
- \`/search?q=red\` as a link to the results`,
      ),
      user(-20, "Sounds good, start with the name."),
    ],
    live: [
      ...toolStep(
        "write_file",
        { path: "src/gallery/search.ts" },
        "+export const matches = (photo: Photo, query: string) =>\n+  photo.name.toLowerCase().includes(query.toLowerCase());",
      ),
      ...replyStep(
        "The matching is in. Next is the box to type in, above the photos.",
      ),
    ],
    closing: "You can search the gallery by name now. Colours come next.",
  },
  "demo-tests": {
    items: [
      user(-7500, "The upload test fails about one time in five. Why?", 200),
      thinking(-7490, "Something in it depends on time."),
      tool(
        -7480,
        "run_shell_command",
        { command: "pnpm test upload --repeat 20" },
        "16 passed, 4 failed\n  expected 3 files, got 2",
      ),
      tool(
        -7400,
        "edit_file",
        { path: "src/upload/upload.test.ts" },
        "-  await sleep(50);\n+  await waitFor(() => expect(files()).toHaveLength(3));",
      ),
      reply(
        -7300,
        "It waited 50 ms for three uploads, which isn't always enough. It now waits **until all three are there**, and passed 200 times in a row.",
      ),
    ],
  },
  "demo-deps": {
    items: [
      user(-90_200, "Update the image library to its newest version.", 200),
      tool(
        -90_150,
        "run_shell_command",
        { command: "pnpm add sharp@latest" },
        "ERR  The registry didn't answer",
      ),
      reply(
        -90_000,
        "I couldn't download it: the package registry didn't answer. Nothing was changed.",
      ),
    ],
  },
  "demo-feed": {
    needsCleanup: true,
    items: [
      user(-700, "Add an RSS feed to the blog.", 300),
      tool(
        -680,
        "write_file",
        { path: "src/feed.xml.ts" },
        "+export const GET = () => rss({ title, posts });",
      ),
      reply(
        -400,
        "The feed is at `/feed.xml`, with the ten newest posts. A sub-agent is checking it in a few feed readers.",
      ),
    ],
    subAgents: [
      {
        id: "demo-readers",
        description: "Try the feed in feed readers",
        at: -420,
        model: "opus",
      },
    ],
  },
  "demo-loose": {
    items: [
      user(-200_060, "Which image format is smallest?", 20),
      reply(
        -200_000,
        `For photos, usually **AVIF**:

\`\`\`ui
{
  "type": "chart",
  "kind": "bar",
  "title": "The same photo",
  "unit": "KB",
  "labels": ["JPEG", "WebP", "AVIF"],
  "series": [{ "name": "Size", "values": [240, 170, 120] }]
}
\`\`\`

WebP opens in more places, and is quicker to make.`,
      ),
    ],
  },
  "demo-dark": {
    items: [
      user(-260_400, "Add a dark theme that follows the phone's setting.", 400),
      tool(
        -260_300,
        "edit_file",
        { path: "src/theme.css" },
        "+@media (prefers-color-scheme: dark) {",
      ),
      reply(
        -260_000,
        "The site now goes dark when the phone does. Photos keep their colors.",
      ),
    ],
  },

  // Sub-agents and side threads, which the list doesn't have.
  "demo-cart": {
    items: [
      user(-88, "Find where the cart shows product photos and at which size."),
      tool(
        -80,
        "grep",
        { pattern: "product.photo" },
        "src/cart/Line.tsx:12\nsrc/cart/Summary.tsx:30",
      ),
      thinking(-60, "Both at 64 px. Is there a third in the menu?"),
    ],
  },
  "demo-receipt": {
    items: [
      user(
        -87,
        "Find where the receipt shows product photos and at which size.",
      ),
      tool(-70, "read_file", { path: "src/receipt/Receipt.tsx" }, "…"),
    ],
  },
  "demo-measure": {
    items: [
      user(-2 * HOUR, "Is there a script here that measures a page?", 9),
      tool(
        -2 * HOUR + 5,
        "read_file",
        { path: "package.json" },
        '"measure": "node scripts/measure.ts"',
      ),
      reply(-2 * HOUR + 9, "Yes: `pnpm measure <page>`."),
    ],
  },
  "demo-readers": {
    items: [
      user(-420, "Open /feed.xml in a few feed readers and say what's off."),
      tool(
        -400,
        "run_shell_command",
        { command: "pnpm dev" },
        "Listening on port 3000",
      ),
    ],
  },
  "demo-aside": {
    items: [
      user(-80 * MINUTE, "What does decoding=async do?", 6),
      reply(
        -80 * MINUTE + 6,
        "It lets the browser show the rest of the page before it has decoded the photo.",
      ),
    ],
  },
};
