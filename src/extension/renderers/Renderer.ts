import type * as vscode from 'vscode';

/** Result of rendering a page for the preview. */
export interface RenderResult {
    /**
     * HTML fragment to place into the preview body. Elements may carry
     * `data-line` attributes with their zero-based source line, which the
     * preview uses for scroll synchronisation.
     */
    html: string;
    /** Whether the HTML comes from outside the extension and must be sanitised before display. */
    sanitize?: boolean;
    /** A short message shown above the content, for example why a fallback renderer was used. */
    notice?: string;
    /** Links shown with the notice, for example to the setting that fixes the problem. */
    noticeActions?: NoticeAction[];
}

/** A link shown with a notice. Clicking it opens a web page or runs a command. */
export interface NoticeAction {
    /** The link text. */
    label: string;
    /** The web page to open, with `http` or `https`. */
    url?: string;
    /** The command to run, if no URL is given. */
    command?: string;
    /** The arguments of the command. */
    arguments?: unknown[];
}

/** Environment of one render: the webview the result is shown in. */
export interface RenderContext {
    /** The preview webview, for converting file URIs into webview URIs. */
    webview: vscode.Webview;
}

/**
 * Turns DokuWiki source into HTML for the preview. Implementations: the
 * built-in TypeScript renderer, and a remote renderer that asks a DokuWiki
 * server.
 */
export interface Renderer {
    /**
     * Renders a document.
     *
     * @param document The document, with its current, possibly unsaved, text.
     * @param context The webview the result is displayed in.
     * @returns The rendered result.
     */
    render(document: vscode.TextDocument, context: RenderContext): Promise<RenderResult>;
}
