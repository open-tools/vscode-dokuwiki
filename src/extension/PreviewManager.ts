import * as vscode from 'vscode';
import { PreviewPanel, type PreviewHost } from './PreviewPanel';
import type { Renderer } from './renderers/Renderer';
import type { WikiContext } from './WikiContext';

/** View type of the preview webview panels. */
export const PREVIEW_VIEW_TYPE = 'dokuwiki.preview';

/** State the webview stores, used to restore previews after a reload. */
interface PreviewState {
    uri?: string;
}

/**
 * Keeps one preview panel per document, forwards document changes to it and
 * synchronises scrolling between editors and previews.
 */
export class PreviewManager implements vscode.Disposable, PreviewHost, vscode.WebviewPanelSerializer<PreviewState> {
    private readonly previews = new Map<string, PreviewPanel>();
    private readonly disposables: vscode.Disposable[] = [];
    /** Editor scroll events before this time are echoes of a preview scroll and are ignored. */
    private ignoreEditorScrollUntil = 0;

    /**
     * Creates the manager and starts listening for document, editor and settings changes.
     *
     * @param extensionUri Root of the extension, passed on to the panels.
     * @param renderer The renderer used by all previews.
     * @param wiki The wiki context service.
     */
    public constructor(
        public readonly extensionUri: vscode.Uri,
        public readonly renderer: Renderer,
        public readonly wiki: WikiContext,
    ) {
        this.disposables.push(
            vscode.workspace.onDidChangeTextDocument((event) => {
                this.previews.get(event.document.uri.toString())?.scheduleUpdate();
            }),
            vscode.window.onDidChangeTextEditorVisibleRanges((event) => this.onEditorScrolled(event)),
            vscode.workspace.onDidChangeConfiguration((event) => {
                if (event.affectsConfiguration('dokuwiki')) {
                    for (const preview of this.previews.values()) {
                        preview.reload(this.firstVisibleLine(preview.document));
                    }
                }
            }),
            wiki.onDidChange(() => {
                for (const preview of this.previews.values()) {
                    preview.scheduleUpdate();
                }
            }),
            vscode.window.registerWebviewPanelSerializer(PREVIEW_VIEW_TYPE, this),
        );
    }

    /**
     * Opens the preview of a document, or reveals it if it is already open.
     *
     * @param document The DokuWiki document to preview.
     * @param viewColumn Where to open a new panel, e.g. beside the editor.
     */
    public async show(document: vscode.TextDocument, viewColumn: vscode.ViewColumn): Promise<void> {
        const existing = this.previews.get(document.uri.toString());
        if (existing) {
            existing.reveal();
            return;
        }
        const panel = vscode.window.createWebviewPanel(
            PREVIEW_VIEW_TYPE,
            previewTitle(document),
            { viewColumn, preserveFocus: true },
            await this.webviewOptions(document),
        );
        this.attach(panel, document);
    }

    /** Re-renders all open previews, for example after a server token changed. */
    public refreshAll(): void {
        for (const preview of this.previews.values()) {
            preview.reload(this.firstVisibleLine(preview.document));
        }
    }

    /**
     * Restores a preview after VS Code was reloaded.
     *
     * @param panel The restored panel.
     * @param state The state the webview stored.
     */
    public async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: PreviewState | undefined): Promise<void> {
        let document: vscode.TextDocument;
        try {
            document = await vscode.workspace.openTextDocument(vscode.Uri.parse(state?.uri ?? ''));
        } catch {
            panel.dispose();
            return;
        }
        panel.webview.options = await this.webviewOptions(document);
        panel.title = previewTitle(document);
        this.attach(panel, document);
    }

    /**
     * Scrolls the editors of a document to the line shown at the top of its preview.
     *
     * @param document The previewed document.
     * @param line The (fractional) source line.
     */
    public revealLine(document: vscode.TextDocument, line: number): void {
        const settings = vscode.workspace.getConfiguration('dokuwiki.preview', document.uri);
        if (!settings.get<boolean>('scrollEditorWithPreview', true)) {
            return;
        }
        const target = Math.max(0, Math.min(document.lineCount - 1, Math.floor(line)));
        for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document === document) {
                this.ignoreEditorScrollUntil = Date.now() + 300;
                editor.revealRange(new vscode.Range(target, 0, target, 0), vscode.TextEditorRevealType.AtTop);
            }
        }
    }

    /**
     * Creates the preview object for a panel.
     *
     * @param panel The webview panel.
     * @param document The previewed document.
     */
    private attach(panel: vscode.WebviewPanel, document: vscode.TextDocument): void {
        const key = document.uri.toString();
        this.previews.set(
            key,
            new PreviewPanel(panel, document, this, () => this.previews.delete(key), this.firstVisibleLine(document)),
        );
    }

    /**
     * Scrolls the preview of a document when its editor scrolls.
     *
     * @param event The editor's visible range change.
     */
    private onEditorScrolled(event: vscode.TextEditorVisibleRangesChangeEvent): void {
        const preview = this.previews.get(event.textEditor.document.uri.toString());
        if (!preview || Date.now() < this.ignoreEditorScrollUntil) {
            return;
        }
        const settings = vscode.workspace.getConfiguration('dokuwiki.preview', event.textEditor.document.uri);
        const line = this.firstVisibleLine(event.textEditor.document, event.textEditor);
        if (settings.get<boolean>('scrollPreviewWithEditor', true) && line !== undefined) {
            preview.scrollToLine(line);
        }
    }

    /**
     * Returns the first visible line of the editor showing a document.
     *
     * @param document The document.
     * @param editor The editor to use, if known.
     * @returns The line, or `undefined` if no editor shows the document.
     */
    private firstVisibleLine(document: vscode.TextDocument, editor?: vscode.TextEditor): number | undefined {
        const source = editor ?? vscode.window.visibleTextEditors.find((candidate) => candidate.document === document);
        return source?.visibleRanges[0]?.start.line;
    }

    /**
     * Builds the webview options: scripts on, and local resources limited to
     * the extension, the document's workspace folder and its wiki folders.
     *
     * @param document The previewed document.
     * @returns The options.
     */
    private async webviewOptions(document: vscode.TextDocument): Promise<vscode.WebviewPanelOptions & vscode.WebviewOptions> {
        const { location } = await this.wiki.get(document.uri);
        const roots = [
            vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
            vscode.Uri.joinPath(this.extensionUri, 'media'),
            vscode.workspace.getWorkspaceFolder(document.uri)?.uri,
            location.mediaRoot,
            location.smileyRoot,
        ];
        return {
            enableScripts: true,
            enableFindWidget: true,
            localResourceRoots: roots.filter((uri): uri is vscode.Uri => uri !== undefined),
        };
    }

    /** Closes all previews and stops listening for changes. */
    public dispose(): void {
        for (const preview of [...this.previews.values()]) {
            preview.dispose();
        }
        this.previews.clear();
        for (const disposable of this.disposables) {
            disposable.dispose();
        }
    }
}

/**
 * Builds the tab title of a preview.
 *
 * @param document The previewed document.
 * @returns The title.
 */
function previewTitle(document: vscode.TextDocument): string {
    return vscode.l10n.t('Preview {0}', document.uri.path.split('/').pop() ?? document.uri.path);
}
