import * as vscode from 'vscode';
import { PreviewPanel } from './PreviewPanel';
import type { Renderer } from './renderers/Renderer';
import { WikiLocation } from './wiki';

/** Keeps one preview panel per document and forwards document changes to it. */
export class PreviewManager implements vscode.Disposable {
    private readonly previews = new Map<string, PreviewPanel>();
    private readonly disposables: vscode.Disposable[] = [];

    /**
     * Creates the manager and starts listening for document changes.
     *
     * @param extensionUri Root of the extension, passed on to the panels.
     * @param renderer The renderer used by all previews.
     */
    public constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly renderer: Renderer,
    ) {
        this.disposables.push(
            vscode.workspace.onDidChangeTextDocument((event) => {
                this.previews.get(event.document.uri.toString())?.scheduleUpdate();
            }),
        );
    }

    /**
     * Opens the preview of a document, or reveals it if it is already open.
     *
     * @param document The DokuWiki document to preview.
     * @param viewColumn Where to open a new panel, e.g. beside the editor.
     */
    public show(document: vscode.TextDocument, viewColumn: vscode.ViewColumn): void {
        const key = document.uri.toString();
        const existing = this.previews.get(key);
        if (existing) {
            existing.reveal();
            return;
        }
        const name = document.uri.path.split('/').pop() ?? document.uri.path;
        const panel = vscode.window.createWebviewPanel(
            'dokuwiki.preview',
            vscode.l10n.t('Preview {0}', name),
            { viewColumn, preserveFocus: true },
            {
                enableScripts: true,
                localResourceRoots: [
                    vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
                    vscode.Uri.joinPath(this.extensionUri, 'media'),
                    ...[WikiLocation.of(document.uri).mediaRoot].filter((uri): uri is vscode.Uri => !!uri),
                ],
            },
        );
        this.previews.set(
            key,
            new PreviewPanel(panel, document, this.renderer, this.extensionUri, () => this.previews.delete(key)),
        );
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
