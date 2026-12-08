import * as vscode from 'vscode';
import { lineOf, parseDocument } from '../documentModel';
import type { WikiContext } from '../WikiContext';
import { classifyApiError } from './apiErrors';
import type { NoticeAction, RenderContext, Renderer, RenderResult } from './Renderer';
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
export class RemoteRenderError extends Error {
    /**
     * @param message The message for the user.
     * @param actions Links shown with the message, for example to the setting that fixes the problem.
     */
    public constructor(
        message: string,
        public readonly actions: NoticeAction[] = [],
    ) {
        super(message);
    }
}

/** The error object of a JSON-RPC response. */
interface ApiError {
    /** The error code. */
    code?: number;
    /** The server's error message. */
    message?: string;
}

/**
 * Returns a link to a page of the wiki.
 *
 * @param server The server settings.
 * @param label The link text.
 * @param target The part of the URL after `doku.php`, for example `?do=profile`.
 * @returns The link.
 */
function wikiAction(server: ServerSettings, label: string, target: string): NoticeAction {
    return { label, url: new URL(`doku.php${target}`, server.url).toString() };
}

/**
 * Returns a link to the setting of the wiki's configuration manager that fixes a problem.
 *
 * @param server The server settings.
 * @param setting The key of the setting, for example `remote`.
 * @returns The link.
 */
function configAction(server: ServerSettings, setting: string): NoticeAction {
    return wikiAction(server, vscode.l10n.t("Open the wiki's configuration"), `?do=admin&page=config#config___${setting}`);
}

/**
 * Returns the links for a missing or rejected API token: the profile on the
 * wiki where tokens are created, and the command that stores one.
 *
 * @param server The server settings.
 * @param uri The previewed document, which tells the command which server the token is for.
 * @returns The links.
 */
function tokenActions(server: ServerSettings, uri: vscode.Uri): NoticeAction[] {
    return [
        wikiAction(server, vscode.l10n.t('Open your profile on the wiki'), '?do=profile'),
        { label: vscode.l10n.t('Set Server Token'), command: 'dokuwiki.setServerToken', arguments: [uri.toString()] },
    ];
}

/**
 * Explains an error the server reported, with the setting or step that fixes it.
 *
 * @param server The server settings.
 * @param uri The previewed document.
 * @param page The page ID the text was rendered for.
 * @param status The HTTP status of the response.
 * @param error The error object of the response.
 * @returns The error with the message and links for the user.
 */
function apiError(server: ServerSettings, uri: vscode.Uri, page: string, status: number, error: ApiError): RemoteRenderError {
    switch (classifyApiError(status, error.code)) {
        case 'disabled':
            return new RemoteRenderError(
                vscode.l10n.t(
                    'The remote API is turned off on {0}. Turn on the setting "remote" in the wiki\'s configuration.',
                    server.origin,
                ),
                [configAction(server, 'remote')],
            );
        case 'token':
            return new RemoteRenderError(
                vscode.l10n.t(
                    '{0} did not accept the API token. Create a new token in your user profile on the wiki and run "DokuWiki: Set Server Token".',
                    server.origin,
                ),
                tokenActions(server, uri),
            );
        case 'forbidden':
            return new RemoteRenderError(
                vscode.l10n.t(
                    '{0} refused the request. The setting "remoteuser" in the wiki\'s configuration must name the token\'s user or one of its groups (while it is not set, no one may use the API), and the user needs edit rights on the page {1}.',
                    server.origin,
                    page,
                ),
                [configAction(server, 'remoteuser')],
            );
        case 'noPlugin':
            return new RemoteRenderError(
                vscode.l10n.t('The DokuWiki plugin "renderapi" is not installed on {0}.', server.origin),
                [wikiAction(server, vscode.l10n.t("Open the wiki's extension manager"), '?do=admin&page=extension')],
            );
        default:
            return new RemoteRenderError(
                vscode.l10n.t('{0} reported an error: {1}', server.origin, error.message ?? String(error.code)),
            );
    }
}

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
            throw new RemoteRenderError(vscode.l10n.t('No DokuWiki server is configured (setting "dokuwiki.server.url").'), [
                { label: vscode.l10n.t('Open Settings'), command: 'workbench.action.openSettings', arguments: ['dokuwiki.server.url'] },
            ]);
        }
        const token = await this.secrets.get(tokenKey(server.origin));
        if (!token) {
            throw new RemoteRenderError(
                vscode.l10n.t('No API token is stored for {0}. Run "DokuWiki: Set Server Token".', server.origin),
                tokenActions(server, document.uri),
            );
        }
        const { location, config } = await this.wiki.get(document.uri);
        const text = document.getText().replace(/\r\n?/g, '\n');
        const html = await this.call(server, token, text, location.pageId || FALLBACK_PAGE_ID, document.uri);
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
     * @param uri The previewed document, for the links shown with an error.
     * @returns The rendered XHTML.
     * @throws RemoteRenderError on network, HTTP or API errors.
     */
    private async call(server: ServerSettings, token: string, text: string, page: string, uri: vscode.Uri): Promise<string> {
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
        // DokuWiki sends its error object with an HTTP error status, so the body is read first.
        let body: { result?: unknown; error?: ApiError } | undefined;
        try {
            body = (await response.json()) as typeof body;
        } catch {
            body = undefined;
        }
        if (body?.error) {
            throw apiError(server, uri, page, response.status, body.error);
        }
        if (!response.ok) {
            throw new RemoteRenderError(vscode.l10n.t('{0} answered with HTTP status {1}.', server.origin, response.status));
        }
        if (!body) {
            throw new RemoteRenderError(vscode.l10n.t('{0} did not answer with JSON. Is the URL correct?', server.origin));
        }
        if (typeof body.result !== 'string') {
            throw new RemoteRenderError(vscode.l10n.t('{0} returned an unexpected result.', server.origin));
        }
        return body.result;
    }
}
