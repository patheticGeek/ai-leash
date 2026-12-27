import type {
  Attachment,
  BrowserBounds,
  BrowserHistoryAction,
  BrowserState,
  CheckoutRef,
  FontFamilyInfo,
  UpdateInfo,
} from "@ai-leash/core/types";
import { invoke } from "@tauri-apps/api/core";

// What only the desktop's own shell can do: the file manager and other programs,
// its own files and fonts, raw bytes, the Browser tab. Which commands there may
// be is held in src-tauri (`command_list.rs`); all the rest is the host's
// (`host.ts`).
export const api = {
  // Shows a checkout, or something in it, in the file manager.
  openCheckoutFolder: (checkout: CheckoutRef) =>
    invoke<void>("open_checkout_folder", { checkout }),
  revealCheckoutEntry: (checkout: CheckoutRef, path: string) =>
    invoke<void>("reveal_checkout_entry", { checkout, path }),
  // An address for an `.html` file and what it links to
  // (`crates/core/src/project_pages.rs`).
  openProjectPage: (checkout: CheckoutRef, path: string) =>
    invoke<{ origin: string; path: string }>("open_project_page", {
      checkout,
      path,
    }),
  // The full path of the file behind an address on such a page.
  findProjectPageFile: (origin: string, path: string) =>
    invoke<string>("find_project_page_file", { origin, path }),
  // An image's or PDF's bytes (`MediaFileTab`) as they are, which the host
  // API's `files.bytes` has only as text.
  readFileBytes: (checkout: CheckoutRef, path: string) =>
    invoke<ArrayBuffer>("read_file_bytes", { checkout, path }),
  // Hands a checkout file to the OS's default app for its type.
  openFileExternally: (checkout: CheckoutRef, path: string) =>
    invoke<void>("open_file_externally", { checkout, path }),
  // Anywhere on disk — only for a path the user picked in a Save dialog.
  saveTextFileAs: (path: string, contents: string) =>
    invoke<void>("save_text_file_as", { path, contents }),
  openInIde: (command: string, path: string) =>
    invoke<void>("open_in_ide", { command, path }),
  listSystemFonts: () => invoke<FontFamilyInfo[]>("list_system_fonts"),
  checkForUpdate: () => invoke<UpdateInfo | null>("check_for_update"),
  // Attachments (#73): copy a file from disk, or pasted bytes, into the
  // app's attachments folder.
  stageAttachmentPath: (path: string) =>
    invoke<Attachment>("stage_attachment_path", { path }),
  stageAttachmentBytes: async (file: File) =>
    invoke<Attachment>(
      "stage_attachment_bytes",
      new Uint8Array(await file.arrayBuffer()),
      { headers: { "x-attachment-name": encodeURIComponent(file.name) } },
    ),
  // Opens it with the OS's default app, or shows it in the file manager.
  openAttachment: (id: string, reveal: boolean) =>
    invoke<void>("open_attachment", { id, reveal }),
  // Opens a local file (an existing absolute path) with the OS's default
  // app: a Markdown link outside the thread's checkout, once confirmed.
  openPathExternally: (path: string) =>
    invoke<void>("open_path_externally", { path }),
  reportFrontendCrash: (kind: string, message: string, stack?: string) =>
    invoke<void>("report_frontend_crash", { kind, message, stack }),
  getCrashLog: () => invoke<string>("get_crash_log"),
  clearCrashLog: () => invoke<void>("clear_crash_log"),
  // The Browser tab (`src-tauri/src/browser`). Rust decides what may load, and
  // reports every change of a tab's page on `browser://state`. Pages are
  // driven through `lib/browserPages.ts`, which puts these in order.
  browserSupported: () => invoke<boolean>("browser_supported"),
  // Makes the page if the tab has none, unless `url` is refused; else shows
  // the one it has and ignores `url`.
  browserOpen: (tabId: string, url: string, bounds: BrowserBounds) =>
    invoke<BrowserState>("browser_open", { tabId, url, bounds }),
  browserNavigate: (tabId: string, url: string) =>
    invoke<BrowserState>("browser_navigate", { tabId, url }),
  browserHistory: (tabId: string, action: BrowserHistoryAction) =>
    invoke<void>("browser_history", { tabId, action }),
  // Until the tab closes.
  browserAllowOnce: (tabId: string, host: string) =>
    invoke<BrowserState>("browser_allow_once", { tabId, host }),
  browserDismissBlocked: (tabId: string) =>
    invoke<void>("browser_dismiss_blocked", { tabId }),
  browserSetBounds: (tabId: string, bounds: BrowserBounds) =>
    invoke<void>("browser_set_bounds", { tabId, bounds }),
  browserSetVisible: (tabId: string, visible: boolean) =>
    invoke<void>("browser_set_visible", { tabId, visible }),
  browserFocus: (tabId: string) => invoke<void>("browser_focus", { tabId }),
  // What's on screen in the page, as a JPEG or PNG.
  browserSnapshot: (tabId: string) =>
    invoke<ArrayBuffer>("browser_snapshot", { tabId }),
  browserClose: (tabId: string) => invoke<void>("browser_close", { tabId }),
  browserClearData: () => invoke<void>("browser_clear_data"),
};
