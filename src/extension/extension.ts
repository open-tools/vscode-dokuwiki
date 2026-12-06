import * as vscode from 'vscode';
import { PreviewManager } from './PreviewManager';
import { BuiltinRenderer } from './renderers/BuiltinRenderer';

/**
 * Activates the extension: registers the preview commands. The same code is
 * bundled for desktop (Node) and web (webworker) hosts.
 *
 * @param context The extension context that owns all registered disposables.
 */
export function activate(context: vscode.ExtensionContext): void {
    const previews = new PreviewManager(context.extensionUri, new BuiltinRenderer(context.extensionUri));
    context.subscriptions.push(
        previews,
        vscode.commands.registerCommand('dokuwiki.showPreview', (uri?: vscode.Uri) =>
            showPreview(previews, uri, vscode.ViewColumn.Active),
        ),
        vscode.commands.registerCommand('dokuwiki.showPreviewToSide', (uri?: vscode.Uri) =>
            showPreview(previews, uri, vscode.ViewColumn.Beside),
        ),
    );
}

/**
 * Opens the preview for a document given by URI (from menus) or for the
 * active editor (from the command palette or a keybinding).
 *
 * @param previews The manager that owns the preview panels.
 * @param uri The resource the command was invoked on, if any.
 * @param viewColumn Where to open the preview.
 */
async function showPreview(
    previews: PreviewManager,
    uri: vscode.Uri | undefined,
    viewColumn: vscode.ViewColumn,
): Promise<void> {
    const document = uri ? await vscode.workspace.openTextDocument(uri) : vscode.window.activeTextEditor?.document;
    if (document) {
        previews.show(document, viewColumn);
    }
}

/** Deactivates the extension; all resources are released via the context. */
export function deactivate(): void {
    // Nothing to do: disposables are registered in context.subscriptions.
}
