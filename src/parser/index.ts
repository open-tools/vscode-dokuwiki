/**
 * Public entry point of the DokuWiki parser. No `vscode` imports allowed in
 * this folder (enforced by ESLint).
 */
export * from './types';
export { parse, headerLevel } from './parser';
export { renderXhtml, escapeHtml } from './xhtml';

import { parse } from './parser';
import { renderXhtml } from './xhtml';

/**
 * Parses and renders DokuWiki text in one step.
 *
 * @param text The complete wiki page source.
 * @returns The rendered HTML fragment.
 */
export function toXhtml(text: string): string {
    return renderXhtml(parse(text));
}
