import type * as PdfJs from "pdfjs-dist";

// pdf.js, loaded the first time a PDF is opened (it's large), with its
// worker. The legacy build: it carries the polyfills older WebKit (an older
// macOS's WKWebView) needs; WebKitGTK has no PDF viewer of its own, so the
// side panel renders PDFs with this on every platform.

export type PdfJsModule = typeof PdfJs;
export type PdfDocument = PdfJs.PDFDocumentProxy;

let loading: Promise<PdfJsModule> | null = null;

export function loadPdfJs(): Promise<PdfJsModule> {
  loading ??= Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs as unknown as PdfJsModule;
  });
  return loading;
}

// The data pdf.js fetches for some PDFs: CMaps (CJK text without embedded
// fonts), the 14 standard fonts, and its wasm decoders (JPEG 2000 images,
// ICC colour). Bundled as hashed assets and fetched only when a PDF asks,
// through `BundledDataFactory` — pdf.js would otherwise want a directory
// URL, which a hashed build doesn't have. The globs are relative to this
// file (this package's own `node_modules/pdfjs-dist`), so they find the same
// files whichever app compiles it.
const PDFJS_DIR = "../../node_modules/pdfjs-dist";
const ASSETS: Record<string, () => Promise<unknown>> = {
  ...import.meta.glob("../../node_modules/pdfjs-dist/cmaps/*", {
    query: "?url",
    import: "default",
  }),
  ...import.meta.glob("../../node_modules/pdfjs-dist/standard_fonts/*", {
    query: "?url",
    import: "default",
  }),
  ...import.meta.glob("../../node_modules/pdfjs-dist/wasm/*", {
    query: "?url",
    import: "default",
  }),
};

const ASSET_DIRS: Record<string, string> = {
  cMapUrl: "cmaps",
  standardFontDataUrl: "standard_fonts",
  wasmUrl: "wasm",
};

/** pdf.js's `BinaryDataFactory`: serves its data files from the bundle. */
export class BundledDataFactory {
  async fetch({
    kind,
    filename,
  }: {
    kind: string;
    filename: string;
  }): Promise<Uint8Array> {
    const load = ASSETS[`${PDFJS_DIR}/${ASSET_DIRS[kind]}/${filename}`];
    if (!load) throw new Error(`No bundled pdf.js file ${kind} ${filename}`);
    const url = (await load()) as string;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Couldn't load ${url}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** Opens a PDF from its bytes (a copy is handed to the worker). */
export async function openPdf(data: Uint8Array) {
  const pdfjs = await loadPdfJs();
  return pdfjs.getDocument({
    data: data.slice(),
    // The factories below run here, not in the worker, which can't reach
    // the bundled files.
    useWorkerFetch: false,
    cMapUrl: "bundled/",
    standardFontDataUrl: "bundled/",
    wasmUrl: "bundled/",
    BinaryDataFactory: BundledDataFactory,
  });
}
