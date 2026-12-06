import * as vscode from 'vscode';
import type { Renderer } from './renderers/Renderer';
import { fileExists, WikiLocation } from './wiki';

/** Messages the webview sends to the extension. */
type WebviewMessage =
    | { type: 'openLink'; href: string }
    | { type: 'openPage'; id: string }
    | { type: 'openMedia'; id: string };

/**
 * One preview webview showing the rendered content of one DokuWiki document.
 * Updates are debounced; responses that arrive out of order are dropped.
 */
export class PreviewPanel implements vscode.Disposable {
    private readonly disposables: vscode.Disposable[] = [];
    private updateTimer: ReturnType<typeof setTimeout> | undefined;
    private sequence = 0;
    private disposed = false;

    /**
     * Creates the panel and renders the document once.
     *
     * @param panel The webview panel this preview draws into.
     * @param document The document whose content is previewed.
     * @param renderer The renderer that turns the source into HTML.
     * @param extensionUri Root of the extension, for loading the webview script and styles.
     * @param onDispose Called once when the panel is closed.
     */
    public constructor(
        private readonly panel: vscode.WebviewPanel,
        public readonly document: vscode.TextDocument,
        private readonly renderer: Renderer,
        private readonly extensionUri: vscode.Uri,
        onDispose: () => void,
    ) {
        this.panel.webview.html = this.buildShell();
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
     * Renders the current document text and sends it to the webview, unless a
     * newer update has been started in the meantime.
     */
    private async update(): Promise<void> {
        const sequence = ++this.sequence;
        const result = await this.renderer.render(this.document.getText(), this.document, {
            webview: this.panel.webview,
        });
        if (this.disposed || sequence !== this.sequence) {
            return;
        }
        void this.panel.webview.postMessage({ type: 'update', html: result.html });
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
                void this.openPage(message.id);
                break;
            case 'openMedia': {
                const file = WikiLocation.of(this.document.uri).mediaFile(message.id);
                if (file) {
                    void vscode.commands.executeCommand('vscode.open', file);
                }
                break;
            }
        }
    }

    /**
     * Opens a linked wiki page in the editor group of the source document.
     * A missing page opens as a new, unsaved file at its future location.
     *
     * @param id The clean page ID.
     */
    private async openPage(id: string): Promise<void> {
        const file = WikiLocation.of(this.document.uri).pageFile(id);
        if (!file) {
            return;
        }
        const target = (await fileExists(file)) ? file : file.with({ scheme: 'untitled' });
        const column =
            vscode.window.visibleTextEditors.find((editor) => editor.document === this.document)?.viewColumn ??
            vscode.ViewColumn.Active;
        await vscode.window.showTextDocument(target, { viewColumn: column });
    }

    /**
     * Builds the static HTML shell of the webview. The content is filled in
     * through `update` messages, so the shell is loaded only once.
     *
     * @returns The webview HTML document.
     */
    private buildShell(): string {
        const webview = this.panel.webview;
        const nonce = createNonce();
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'preview.js'));
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'preview.css'));
        const csp = [
            "default-src 'none'",
            `style-src ${webview.cspSource}`,
            `img-src ${webview.cspSource} https: data:`,
            `media-src ${webview.cspSource} https:`,
            `script-src 'nonce-${nonce}'`,
        ].join('; ');
        return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${styleUri.toString()}">
</head>
<body>
<main id="dokuwiki-content" class="dokuwiki"></main>
<script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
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
