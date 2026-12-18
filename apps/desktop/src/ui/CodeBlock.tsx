import {
  CodeBlock as AstryxCodeBlock,
  type CodeBlockProps as AstryxCodeBlockProps,
} from "@astryxdesign/core/CodeBlock";
import { useCodeLanguage } from "../lib/codeHighlight";

export type CodeBlockProps = Omit<
  AstryxCodeBlockProps,
  "language" | "tokenizer"
> & {
  /** A fence's info string or a fixed name (`ts`, `json`, `bash`). */
  language?: string;
  /** A file the code is from (the Diff tab): picks the language by its name,
   * as the editor does, over `language`. */
  path?: string;
};

/** Astryx `CodeBlock`, highlighted by the editor's parsers rather than its
 * own grammars (`lib/codeHighlight.ts`), so code reads the same here as in
 * the editor. Use this, never `@astryxdesign/core/CodeBlock` directly. */
export function CodeBlock({ language, path, ...props }: CodeBlockProps) {
  const codeLanguage = useCodeLanguage(language, path);
  return <AstryxCodeBlock {...props} language={codeLanguage} />;
}
