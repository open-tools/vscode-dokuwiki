import * as assert from 'assert';
import * as vscode from 'vscode';
import { RemoteRenderer, type RemoteRenderError } from '../../src/extension/renderers/RemoteRenderer';
import { WikiContext } from '../../src/extension/WikiContext';

/**
 * Tests the server renderer against a real DokuWiki with the "renderapi"
 * plugin. Runs only when DOKUWIKI_TEST_URL and DOKUWIKI_TEST_TOKEN are set,
 * for example against a local Docker container.
 */
suite('Server renderer', function () {
    const url = process.env.DOKUWIKI_TEST_URL;
    const token = process.env.DOKUWIKI_TEST_TOKEN;
    let wiki: WikiContext;

    suiteSetup(function () {
        if (!url || !token) {
            this.skip();
        }
        wiki = new WikiContext();
    });

    suiteTeardown(async () => {
        wiki?.dispose();
        await vscode.workspace.getConfiguration('dokuwiki.server').update('url', undefined, vscode.ConfigurationTarget.Global);
    });

    /**
     * Creates a renderer whose secret storage holds the given token.
     *
     * @param stored The stored token, if any.
     * @returns The renderer.
     */
    function renderer(stored: string | undefined): RemoteRenderer {
        const secrets = { get: () => Promise.resolve(stored) } as unknown as vscode.SecretStorage;
        return new RemoteRenderer(wiki, secrets);
    }

    test('renders unsaved text on the server', async () => {
        await vscode.workspace.getConfiguration('dokuwiki.server').update('url', url, vscode.ConfigurationTarget.Global);
        const document = await vscode.workspace.openTextDocument({
            language: 'dokuwiki',
            content: '====== Server ======\r\n**bold** [[wiki:syntax]] <WRAP>x</WRAP>',
        });
        const result = await renderer(token).render(document, {} as never);
        assert.ok(result.sanitize);
        assert.match(result.html, /<h1 data-line="0" class="sectionedit1" id="server">Server<\/h1>/);
        assert.match(result.html, /<strong>bold<\/strong>/);
        assert.match(result.html, /data-wiki-id="wiki:syntax"/);
    });

    test('reports a wrong token', async () => {
        await vscode.workspace.getConfiguration('dokuwiki.server').update('url', url, vscode.ConfigurationTarget.Global);
        const document = await vscode.workspace.openTextDocument({ language: 'dokuwiki', content: 'x' });
        for (const stored of ['wrong', undefined]) {
            await assert.rejects(renderer(stored).render(document, {} as never), (error: RemoteRenderError) => {
                assert.match(error.message, stored ? /did not accept the API token/ : /No API token/);
                assert.deepStrictEqual(
                    error.actions.map((action) => action.url ?? action.command),
                    [new URL('doku.php?do=profile', url).toString(), 'dokuwiki.setServerToken'],
                );
                assert.deepStrictEqual(error.actions[1].arguments, [document.uri.toString()]);
                return true;
            });
        }
    });
});
