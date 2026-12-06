/**
 * Public entry point of the DokuWiki parser. No `vscode` imports allowed in
 * this folder (enforced by ESLint).
 */
import { parse } from './parser';
import { renderXhtml, type RenderOptions } from './xhtml';

export * from './types';
export { createConfig, type WikiConfig } from './config';
export { cleanID, sectionID, resolvePageId, resolveMediaId } from './ids';
export { parse, Parser } from './parser';
export { renderXhtml, escapeHtml, DEFAULT_LABELS, type RenderOptions, type RenderLabels } from './xhtml';

/**
 * Parses and renders DokuWiki text in one step.
 *
 * @param text The complete wiki page source.
 * @param options Rendering options; `options.config` is also used for parsing.
 * @returns The rendered HTML fragment.
 */
export function toXhtml(text: string, options: RenderOptions = {}): string {
    return renderXhtml(options.config ? parse(text, options.config) : parse(text), options);
}
