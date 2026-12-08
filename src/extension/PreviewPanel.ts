import * as vscode from 'vscode';
import { openWikiPage } from './navigation';
import { RemoteRenderError, serverSettings } from './renderers/RemoteRenderer';
import type { NoticeAction, Renderer, RenderResult } from './renderers/Renderer';
import { rendererMode } from './renderers/SelectingRenderer';
import type { WikiContext } from './WikiContext';

/** Messages the webview sends to the extension. */
type WebviewMessage =
    | { type: 'openLink'; href: string }
    | { type: 'openPage'; id: string; section: string }
    | { type: 'openMedia'; id: string }
    | { type: 'revealLine'; line: number }
    | { type: 'didDoubleClick'; line: number }
    | { type: 'noticeAction'; index: number };

/** Settings the webview script reads from the page. */
export interface PreviewSettings {
    /** The previewed document, so the panel can be restored after a reload. */
    uri: string;
    /** Whether scrolling the preview scrolls the editor. */
    scrollEditorWithPreview: boolean;
    /** Whether double-clicking the preview jumps to the source line. */
    doubleClickToSwitchToEditor: boolean;
    /** Line to scroll to after the first render. */
    line: number | undefined;
}

/** What the panel needs from its owner. */
export interface PreviewHost {
    /** Renders the page. */
    renderer: Renderer;
    /** Resolves wiki locations, for link navigation. */
    wiki: WikiContext;
    /** Root of the extension, for loading the webview script and styles. */
    extensionUri: vscode.Uri;
    /**
     * Scrolls the source editors of a document, as asked by the preview.
     *
     * @param document The previewed document.
     * @param line The (fractional) source line at the top of the preview.
     */
    revealLine(document: vscode.TextDocument, line: number): void;
}

/**
 * One preview webview showing the rendered content of one DokuWiki document.
 * Updates are debounced; responses that arrive out of order are dropped.
 */
export class PreviewPanel implements vscode.Disposable {
    private readonly disposables: vscode.Disposable[] = [];
    private updateTimer: ReturnType<typeof setTimeout> | undefined;
    private sequence = 0;
    private disposed = false;
    /** The links shown with the current notice. */
    private noticeActions: NoticeAction[] = [];

    /**
     * Creates the panel and renders the document once.
     *
     * @param panel The webview panel this preview draws into.
     * @param document The document whose content is previewed.
     * @param host The owner, providing renderer, wiki context and editor scrolling.
     * @param onDispose Called once when the panel is closed.
     * @param line Source line to show first, for example the editor's first visible line.
     */
    public constructor(
        private readonly panel: vscode.WebviewPanel,
        public readonly document: vscode.TextDocument,
        private readonly host: PreviewHost,
        onDispose: () => void,
        line?: number,
    ) {
        this.panel.webview.html = this.buildShell(line);
        this.disposables.push(
            this.panel.onDidDispose(() => {
                this.dispose();
                onDispose();
            }),
            this.panel.webview.onDidReceiveMessage((message: WebviewMessage) => this.handleMessage(message)),
        );
        void this.update();
    }

    /** Reveals the panel without taking focus from the editor. */
    public reveal(): void {
        this.panel.reveal(undefined, true);
    }

    /** @returns Whether the panel is currently visible. */
    public get visible(): boolean {
        return this.panel.visible;
    }

    /**
     * Schedules a re-render after the configured debounce delay.
     */
    public scheduleUpdate(): void {
        if (this.updateTimer) {
            clearTimeout(this.updateTimer);
        }
        const delay = vscode.workspace
            .getConfiguration('dokuwiki.preview', this.document.uri)
            .get<number>('debounceMs', 200);
        this.updateTimer = setTimeout(() => void this.update(), delay);
    }

    /**
     * Rebuilds the whole webview, for settings that affect the page shell
     * such as custom style sheets.
     *
     * @param line Source line to show after the reload.
     */
    public reload(line?: number): void {
        this.panel.webview.html = this.buildShell(line);
        void this.update();
    }

    /**
     * Scrolls the preview so the given source line is at the top.
     *
     * @param line The (fractional) source line.
     */
    public scrollToLine(line: number): void {
        void this.panel.webview.postMessage({ type: 'scrollToLine', line });
    }

    /**
     * Renders the current document text and sends it to the webview, unless a
     * newer update has been started in the meantime.
     */
    private async update(): Promise<void> {
        const sequence = ++this.sequence;
        let result: RenderResult;
        try {
            result = await this.host.renderer.render(this.document, { webview: this.panel.webview });
        } catch (error) {
            result = {
                html: '',
                notice: error instanceof Error ? error.message : String(error),
                noticeActions: error instanceof RemoteRenderError ? error.actions : [],
            };
        }
        if (this.disposed || sequence !== this.sequence) {
            return;
        }
        // The webview only gets the labels; a click names the link by its index.
        this.noticeActions = result.noticeActions ?? [];
        void this.panel.webview.postMessage({
            type: 'update',
            html: result.html,
            sanitize: result.sanitize ?? false,
            notice: result.notice ?? '',
            noticeActions: this.noticeActions.map((action) => action.label),
        });
    }

    /**
     * Handles a message posted by the webview script.
     *
     * @param message The message received from the webview.
     */
    private handleMessage(message: WebviewMessage): void {
        switch (message.type) {
            case 'openLink':
                if (/^(https?|ftp|mailto):/i.test(message.href)) {
                    void vscode.env.openExternal(vscode.Uri.parse(message.href));
                }
                break;
            case 'openPage':
                void openWikiPage(this.host.wiki, this.document.uri, message.id, message.section, this.sourceColumn());
                break;
            case 'openMedia':
                void this.openMedia(message.id);
                break;
            case 'revealLine':
                this.host.revealLine(this.document, message.line);
                break;
            case 'didDoubleClick':
                void this.showSource(message.line);
                break;
            case 'noticeAction':
                void this.runNoticeAction(message.index);
                break;
        }
    }

    /**
     * Opens the web page or runs the command of a link shown with the notice.
     *
     * @param index The position of the link in the notice's links.
     */
    private async runNoticeAction(index: number): Promise<void> {
        const action = this.noticeActions[index];
        if (action?.url !== undefined) {
            if (/^https?:/i.test(action.url)) {
                await vscode.env.openExternal(vscode.Uri.parse(action.url));
            }
        } else if (action?.command !== undefined) {
            await vscode.commands.executeCommand(action.command, ...(action.arguments ?? []));
        }
    }

    /**
     * Opens a media file in VS Code.
     *
     * @param id The clean media ID.
     */
    private async openMedia(id: string): Promise<void> {
        const file = (await this.host.wiki.get(this.document.uri)).location.mediaFile(id);
        if (file) {
            await vscode.commands.executeCommand('vscode.open', file, { viewColumn: this.sourceColumn() });
        }
    }

    /**
     * Focuses the source editor at the given line.
     *
     * @param line The source line.
     */
    private async showSource(line: number): Promise<void> {
        const position = new vscode.Position(Math.max(0, Math.floor(line)), 0);
        await vscode.window.showTextDocument(this.document, {
            viewColumn: this.sourceColumn(),
            selection: new vscode.Range(position, position),
        });
    }

    /** @returns The editor group showing the source, or the active group. */
    private sourceColumn(): vscode.ViewColumn {
        return (
            vscode.window.visibleTextEditors.find((editor) => editor.document === this.document)?.viewColumn ??
            vscode.ViewColumn.Active
        );
    }

    /**
     * Builds the static HTML shell of the webview. The content is filled in
     * through `update` messages, so the shell is loaded only once.
     *
     * @param line Source line to show after the first render.
     * @returns The webview HTML document.
     */
    private buildShell(line: number | undefined): string {
        const webview = this.panel.webview;
        const nonce = createNonce();
        const config = vscode.workspace.getConfiguration('dokuwiki.preview', this.document.uri);
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.host.extensionUri, 'dist', 'webview', 'preview.js'));
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.host.extensionUri, 'media', 'preview.css'));
        const server = rendererMode(this.document.uri) === 'builtin' ? undefined : serverSettings(this.document.uri);
        const userStyles = config
            .get<string[]>('styles', [])
            .map((style) => this.styleHref(style))
            .filter((href): href is string => href !== undefined);
        if (server && vscode.workspace.getConfiguration('dokuwiki.server', this.document.uri).get<boolean>('useServerStyles')) {
            userStyles.unshift(new URL('lib/exe/css.php', server.url).toString());
        }
        // media and styles may come from the configured wiki server, which may use plain http
        const serverSource = server ? ` ${server.origin}` : '';
        const settings: PreviewSettings = {
            uri: this.document.uri.toString(),
            scrollEditorWithPreview: config.get<boolean>('scrollEditorWithPreview', true),
            doubleClickToSwitchToEditor: config.get<boolean>('doubleClickToSwitchToEditor', true),
            line,
        };
        const csp = [
            "default-src 'none'",
            `style-src ${webview.cspSource} https:${serverSource}`,
            `img-src ${webview.cspSource} https: data:${serverSource}`,
            `media-src ${webview.cspSource} https:${serverSource}`,
            `script-src 'nonce-${nonce}'`,
        ].join('; ');
        return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta id="dokuwiki-preview-settings" data-settings="${escapeText(JSON.stringify(settings))}">
<link rel="stylesheet" href="${styleUri.toString()}">
${userStyles.map((href) => `<link rel="stylesheet" href="${escapeText(href)}">`).join('\n')}
</head>
<body>
<main id="dokuwiki-content" class="dokuwiki"></main>
<script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
    }

    /**
     * Turns an entry of the `dokuwiki.preview.styles` setting into a URL:
     * `https:` URLs are used as they are, file paths are taken relative to
     * the document's workspace folder.
     *
     * @param style The setting entry.
     * @returns The style sheet URL, or `undefined` if it cannot be resolved.
     */
    private styleHref(style: string): string | undefined {
        if (/^https:\/\//i.test(style)) {
            return style;
        }
        const folder = vscode.workspace.getWorkspaceFolder(this.document.uri);
        const file = /^([a-zA-Z]:)?[\\/]/.test(style)
            ? vscode.Uri.file(style)
            : folder
              ? vscode.Uri.joinPath(folder.uri, style)
              : undefined;
        return file ? this.panel.webview.asWebviewUri(file).toString() : undefined;
    }

    /** Closes the panel and releases all listeners. */
    public dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        if (this.updateTimer) {
            clearTimeout(this.updateTimer);
        }
        this.panel.dispose();
        for (const disposable of this.disposables) {
            disposable.dispose();
        }
    }
}

/**
 * Escapes text for use in HTML content and attribute values.
 *
 * @param text The raw text.
 * @returns The escaped text.
 */
function escapeText(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Creates a random nonce for the webview's Content Security Policy.
 *
 * @returns A 32-character alphanumeric string.
 */
function createNonce(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const values = new Uint32Array(32);
    globalThis.crypto.getRandomValues(values);
    return Array.from(values, (value) => chars[value % chars.length]).join('');
}
