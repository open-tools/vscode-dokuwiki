import type * as vscode from 'vscode';

/** Result of rendering a page for the preview. */
export interface RenderResult {
    /** HTML fragment to place into the preview body. */
    html: string;
}

/** Environment of one render: the webview the result is shown in. */
export interface RenderContext {
    /** The preview webview, for converting file URIs into webview URIs. */
    webview: vscode.Webview;
}

/**
 * Turns DokuWiki source into HTML for the preview. Implementations: the
 * built-in TypeScript renderer, and later a remote renderer that asks a
 * DokuWiki server.
 */
export interface Renderer {
    /**
     * Renders the given source text.
     *
     * @param text The current, possibly unsaved, page source.
     * @param document The document the text belongs to, for resolving links and media.
     * @param context The webview the result is displayed in.
     * @returns The rendered result.
     */
    render(text: string, document: vscode.TextDocument, context: RenderContext): Promise<RenderResult>;
}
