import * as vscode from 'vscode';
import { lineOf, parseDocument } from '../documentModel';
import type { WikiContext } from '../WikiContext';
import type { RenderContext, Renderer, RenderResult } from './Renderer';
import { postProcess } from './serverHtml';

/** Page ID used for files outside a wiki; links and media are resolved against it. */
const FALLBACK_PAGE_ID = 'playground:playground';

/** How long to wait for the server, in milliseconds. */
const TIMEOUT_MS = 10000;

/** The connection settings of a document's wiki server. */
export interface ServerSettings {
    /** Base URL of the wiki, ending with `/`. */
    url: string;
    /** Origin of the URL, the key of the stored token. */
    origin: string;
}

/**
 * Reads the server settings that apply to a document.
 *
 * @param uri The document.
 * @returns The settings, or `undefined` if no valid server URL is configured.
 */
export function serverSettings(uri: vscode.Uri | undefined): ServerSettings | undefined {
    const value = vscode.workspace.getConfiguration('dokuwiki.server', uri).get<string>('url', '').trim();
    if (value === '') {
        return undefined;
    }
    try {
        const url = new URL(value.endsWith('/') ? value : `${value}/`);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return undefined;
        }
        url.search = '';
        url.hash = '';
        url.pathname = url.pathname.replace(/(doku\.php|lib\/exe\/jsonrpc\.php)\/?$/, '');
        return { url: url.toString(), origin: url.origin };
    } catch {
        return undefined;
    }
}

/**
 * Returns the key under which the API token of a server is stored.
 *
 * @param origin The server origin.
 * @returns The secret storage key.
 */
export function tokenKey(origin: string): string {
    return `dokuwiki.token:${origin}`;
}

/** An error the server reported or a failed connection, with a message for the user. */
export class RemoteRenderError extends Error {}

/**
 * Renders pages on a DokuWiki server through the `plugin.renderapi.render`
 * API call of the companion plugin "renderapi". The output is exact,
 * including the wiki's syntax plugins. The webview sanitises it before
 * display, and URLs are made absolute so media load from the server.
 */
export class RemoteRenderer implements Renderer {
    /**
     * @param wiki The wiki context service, for the page ID.
     * @param secrets Where the API tokens are stored.
     */
    public constructor(
        private readonly wiki: WikiContext,
        private readonly secrets: vscode.SecretStorage,
    ) {}

    /**
     * Sends the document text to the server and returns the rendered page.
     *
     * @param document The document, with its current, possibly unsaved, text.
     * @param _context The webview (unused: server URLs need no conversion).
     * @returns The rendered result.
     * @throws RemoteRenderError if no server is configured or the call fails.
     */
    public async render(document: vscode.TextDocument, _context: RenderContext): Promise<RenderResult> {
        const server = serverSettings(document.uri);
        if (!server) {
            throw new RemoteRenderError(vscode.l10n.t('No DokuWiki server is configured (setting "dokuwiki.server.url").'));
        }
        const token = await this.secrets.get(tokenKey(server.origin));
        if (!token) {
            throw new RemoteRenderError(
                vscode.l10n.t('No API token is stored for {0}. Run "DokuWiki: Set Server Token".', server.origin),
            );
        }
        const { location, config } = await this.wiki.get(document.uri);
        const text = document.getText().replace(/\r\n?/g, '\n');
        const html = await this.call(server, token, text, location.pageId || FALLBACK_PAGE_ID);
        const parsed = parseDocument(document, config);
        const anchorLines = new Map(
            parsed.outline.headings.map((heading) => [heading.anchor, lineOf(parsed.lineStarts, heading.start)] as const),
        );
        return { html: postProcess(html, server.url, text, anchorLines), sanitize: true };
    }

    /**
     * Calls the render API.
     *
     * @param server The server settings.
     * @param token The API token.
     * @param text The page text.
     * @param page The page ID the text belongs to.
     * @returns The rendered XHTML.
     * @throws RemoteRenderError on network, HTTP or API errors.
     */
    private async call(server: ServerSettings, token: string, text: string, page: string): Promise<string> {
        let response: Response;
        try {
            response = await fetch(new URL('lib/exe/jsonrpc.php', server.url), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'plugin.renderapi.render', params: { text, page } }),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (error) {
            throw new RemoteRenderError(
                vscode.l10n.t('Cannot reach {0}: {1}', server.origin, error instanceof Error ? error.message : String(error)),
            );
        }
        if (!response.ok) {
            throw new RemoteRenderError(vscode.l10n.t('{0} answered with HTTP status {1}.', server.origin, response.status));
        }
        let body: { result?: unknown; error?: { code?: number; message?: string } };
        try {
            body = (await response.json()) as typeof body;
        } catch {
            throw new RemoteRenderError(vscode.l10n.t('{0} did not answer with JSON. Is the URL correct?', server.origin));
        }
        if (body.error) {
            if (body.error.code === -32601) {
                throw new RemoteRenderError(
                    vscode.l10n.t('The DokuWiki plugin "renderapi" is not installed on {0}.', server.origin),
                );
            }
            throw new RemoteRenderError(
                vscode.l10n.t('{0} reported an error: {1}', server.origin, body.error.message ?? String(body.error.code)),
            );
        }
        if (typeof body.result !== 'string') {
            throw new RemoteRenderError(vscode.l10n.t('{0} returned an unexpected result.', server.origin));
        }
        return body.result;
    }
}
