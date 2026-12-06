import * as assert from 'assert';
import * as vscode from 'vscode';

suite('DokuWiki extension', () => {
    test('detects pages below data/pages as DokuWiki', async () => {
        const folder = vscode.workspace.workspaceFolders?.[0];
        assert.ok(folder, 'fixture workspace is open');
        const uri = vscode.Uri.joinPath(folder.uri, 'data', 'pages', 'start.txt');
        const document = await vscode.workspace.openTextDocument(uri);
        assert.strictEqual(document.languageId, 'dokuwiki');
    });

    test('opens the preview to the side', async () => {
        const folder = vscode.workspace.workspaceFolders?.[0];
        assert.ok(folder);
        const document = await vscode.workspace.openTextDocument(
            vscode.Uri.joinPath(folder.uri, 'data', 'pages', 'start.txt'),
        );
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand('dokuwiki.showPreviewToSide', document.uri);
        assert.ok(await waitFor(hasPreviewTab), 'a DokuWiki preview tab is open');
    });
});

/** @returns Whether a DokuWiki preview tab is open in any editor group. */
function hasPreviewTab(): boolean {
    return vscode.window.tabGroups.all
        .flatMap((group) => group.tabs)
        .some((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith('dokuwiki.preview'));
}

/**
 * Polls a condition, because the workbench registers new tabs asynchronously.
 *
 * @param condition The condition to wait for.
 * @param timeoutMs How long to wait at most.
 * @returns Whether the condition became true in time.
 */
async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<boolean> {
    const end = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > end) {
            return false;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return true;
}
