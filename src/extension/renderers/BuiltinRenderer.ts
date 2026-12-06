import type * as vscode from 'vscode';
import { toXhtml } from '../../parser';
import type { Renderer, RenderResult } from './Renderer';

/** Renders pages with the bundled TypeScript parser; needs no server. */
export class BuiltinRenderer implements Renderer {
    /**
     * Renders the given source text with the built-in parser.
     *
     * @param text The current, possibly unsaved, page source.
     * @param _document The document the text belongs to; not used yet.
     * @returns The rendered result.
     */
    public async render(text: string, _document: vscode.TextDocument): Promise<RenderResult> {
        return { html: toXhtml(text) };
    }
}
