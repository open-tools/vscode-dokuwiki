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
        await vscode.commands.executeCommand('dokuwiki.showPreviewToSide');
        const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
        assert.ok(
            tabs.some((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith('dokuwiki.preview')),
            'a DokuWiki preview tab is open',
        );
    });
});
