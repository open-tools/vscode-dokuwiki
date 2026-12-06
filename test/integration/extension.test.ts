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

    test('shows the headings in the outline', async () => {
        const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
            'vscode.executeDocumentSymbolProvider',
            startPage(),
        );
        assert.deepStrictEqual(
            symbols.map((symbol) => [symbol.name, symbol.children.map((child) => child.name)]),
            [['Welcome', ['Links']]],
        );
    });

    test('folds sections and code blocks', async () => {
        const ranges = await vscode.commands.executeCommand<vscode.FoldingRange[]>(
            'vscode.executeFoldingRangeProvider',
            startPage(),
        );
        assert.deepStrictEqual(
            ranges.map((range) => [range.start, range.end]).sort((a, b) => a[0] - b[0]),
            [
                [0, 12],
                [4, 12],
                [10, 12],
            ],
        );
    });

    test('links pages and sections', async () => {
        await vscode.workspace.openTextDocument(startPage());
        const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>('vscode.executeLinkProvider', startPage());
        const targets = links
            .filter((link) => link.target?.scheme === 'command')
            .map((link) => (JSON.parse(decodeURIComponent(link.target?.query ?? '')) as { target: string }[])[0].target);
        assert.deepStrictEqual(targets, ['wiki:syntax', 'wiki:syntax#formatting', '#links']);
    });

    test('completes page IDs and section anchors', async () => {
        // line 8: "Jump to [[wiki:syntax#formatting|formatting]] or [[#links]]."
        const pages = await vscode.commands.executeCommand<vscode.CompletionList>(
            'vscode.executeCompletionItemProvider',
            startPage(),
            new vscode.Position(8, 10),
        );
        const labels = pages.items.map((item) => item.label);
        assert.ok(labels.includes('wiki:syntax') && labels.includes('start'), `pages offered: ${labels.join(', ')}`);
        const sections = await vscode.commands.executeCommand<vscode.CompletionList>(
            'vscode.executeCompletionItemProvider',
            startPage(),
            new vscode.Position(8, 22),
        );
        assert.ok(
            sections.items.some((item) => item.label === 'formatting'),
            'the sections of the linked page are offered',
        );
    });
});

/** @returns The URI of the fixture wiki's start page. */
function startPage(): vscode.Uri {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return vscode.Uri.joinPath(folder.uri, 'data', 'pages', 'start.txt');
}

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
