import * as vscode from 'vscode';
import { sectionID } from '../parser';
import { openWikiPage, resolvePageLink, revealSection, type OpenPageArgs } from './navigation';
import { PreviewManager } from './PreviewManager';
import { registerProviders } from './providers';
import { BuiltinRenderer } from './renderers/BuiltinRenderer';
import { RemoteRenderer, serverSettings, tokenKey } from './renderers/RemoteRenderer';
import { rendererMode, SelectingRenderer, type RendererMode } from './renderers/SelectingRenderer';
import { WikiContext } from './WikiContext';

/**
 * Activates the extension: registers the preview commands and the language
 * features. The same code is bundled for desktop (Node) and web (webworker)
 * hosts.
 *
 * @param context The extension context that owns all registered disposables.
 */
export function activate(context: vscode.ExtensionContext): void {
    const wiki = new WikiContext();
    const renderer = new SelectingRenderer(
        new BuiltinRenderer(context.extensionUri, wiki),
        new RemoteRenderer(wiki, context.secrets),
        context.secrets,
    );
    const previews = new PreviewManager(context.extensionUri, renderer, wiki);
    const status = new RendererStatus(renderer);
    context.subscriptions.push(
        wiki,
        previews,
        status,
        ...registerProviders(wiki),
        vscode.commands.registerCommand('dokuwiki.showPreview', (uri?: vscode.Uri) =>
            showPreview(previews, uri, vscode.ViewColumn.Active),
        ),
        vscode.commands.registerCommand('dokuwiki.showPreviewToSide', (uri?: vscode.Uri) =>
            showPreview(previews, uri, vscode.ViewColumn.Beside),
        ),
        vscode.commands.registerCommand('dokuwiki.openPage', (args: OpenPageArgs) => openPageLink(wiki, args)),
        vscode.commands.registerCommand('dokuwiki.setServerToken', (uri?: unknown) =>
            setServerToken(context.secrets, previews, uri),
        ),
        vscode.commands.registerCommand('dokuwiki.selectRenderer', () => selectRenderer()),
        context.secrets.onDidChange(() => status.update()),
        vscode.workspace.onDidOpenTextDocument((document) => applyFilePatterns(document)),
    );
    for (const document of vscode.workspace.textDocuments) {
        applyFilePatterns(document);
    }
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
        await previews.show(document, viewColumn);
    }
}

/**
 * Follows a link in the editor (document links point to this command).
 *
 * @param wiki The wiki context service.
 * @param args The page containing the link and the link target.
 */
async function openPageLink(wiki: WikiContext, args: OpenPageArgs): Promise<void> {
    const source = vscode.Uri.parse(args.source);
    if (args.target.startsWith('#')) {
        const editor = vscode.window.visibleTextEditors.find((candidate) => candidate.document.uri.toString() === args.source);
        if (editor) {
            await revealSection(wiki, editor, sectionID(args.target.slice(1), null));
        }
        return;
    }
    const resolved = await resolvePageLink(wiki, source, args.target);
    if (resolved) {
        await openWikiPage(wiki, source, resolved.id, resolved.section);
    } else {
        void vscode.window.showInformationMessage(vscode.l10n.t('This file is not inside a DokuWiki "pages" folder.'));
    }
}

/**
 * Asks for the API token of the configured server and stores it in the
 * secret storage; an empty input removes the stored token.
 *
 * @param secrets The secret storage.
 * @param previews The preview manager, to re-render open previews.
 * @param uri The document whose server is meant, as URI or URI string, for example from a link in the
 *     preview, which has the focus then. Without it, the active editor's document is used.
 */
async function setServerToken(secrets: vscode.SecretStorage, previews: PreviewManager, uri?: unknown): Promise<void> {
    const document =
        uri instanceof vscode.Uri ? uri : typeof uri === 'string' ? vscode.Uri.parse(uri) : vscode.window.activeTextEditor?.document.uri;
    const server = serverSettings(document);
    if (!server) {
        const open = vscode.l10n.t('Open Settings');
        const choice = await vscode.window.showWarningMessage(
            vscode.l10n.t('Configure the server URL first (setting "dokuwiki.server.url").'),
            open,
        );
        if (choice === open) {
            await vscode.commands.executeCommand('workbench.action.openSettings', 'dokuwiki.server.url');
        }
        return;
    }
    const token = await vscode.window.showInputBox({
        title: vscode.l10n.t('API token for {0}', server.origin),
        prompt: vscode.l10n.t(
            'Create a token in your DokuWiki user profile ("Authentication Tokens"). Leave empty to remove the stored token.',
        ),
        password: true,
        ignoreFocusOut: true,
    });
    if (token === undefined) {
        return;
    }
    if (token.trim() === '') {
        await secrets.delete(tokenKey(server.origin));
    } else {
        await secrets.store(tokenKey(server.origin), token.trim());
    }
    previews.refreshAll();
}

/**
 * Lets the user choose the renderer for the active document's folder.
 */
async function selectRenderer(): Promise<void> {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const current = rendererMode(uri);
    const items: (vscode.QuickPickItem & { mode: RendererMode })[] = [
        {
            mode: 'auto',
            label: vscode.l10n.t('Automatic'),
            description: vscode.l10n.t('Server when configured, built-in otherwise'),
        },
        { mode: 'builtin', label: vscode.l10n.t('Built-in'), description: vscode.l10n.t('No server needed') },
        { mode: 'server', label: vscode.l10n.t('Server'), description: vscode.l10n.t('Exact, needs the "renderapi" plugin') },
    ];
    for (const item of items) {
        item.picked = item.mode === current;
        if (item.picked) {
            item.label = `$(check) ${item.label}`;
        }
    }
    const choice = await vscode.window.showQuickPick(items, { title: vscode.l10n.t('DokuWiki preview renderer') });
    if (choice) {
        const target = vscode.workspace.workspaceFolders
            ? vscode.ConfigurationTarget.Workspace
            : vscode.ConfigurationTarget.Global;
        await vscode.workspace.getConfiguration('dokuwiki.preview', uri).update('renderer', choice.mode, target);
    }
}

/** Status bar item showing which renderer the active document's preview uses. */
class RendererStatus implements vscode.Disposable {
    private readonly item = vscode.window.createStatusBarItem('dokuwiki.renderer', vscode.StatusBarAlignment.Right, 100);
    private readonly disposables: vscode.Disposable[];

    /**
     * @param renderer The renderer whose mode is shown.
     */
    public constructor(private readonly renderer: SelectingRenderer) {
        this.item.name = vscode.l10n.t('DokuWiki Renderer');
        this.item.command = 'dokuwiki.selectRenderer';
        this.disposables = [
            this.item,
            vscode.window.onDidChangeActiveTextEditor(() => this.update()),
            vscode.workspace.onDidChangeConfiguration((event) => {
                if (event.affectsConfiguration('dokuwiki')) {
                    this.update();
                }
            }),
        ];
        this.update();
    }

    /** Shows the item for DokuWiki documents, with the renderer their preview uses. */
    public update(): void {
        const document = vscode.window.activeTextEditor?.document;
        if (document?.languageId !== 'dokuwiki') {
            this.item.hide();
            return;
        }
        void this.renderer.effectiveMode(document.uri).then((mode) => {
            const server = serverSettings(document.uri);
            this.item.text = mode === 'server' ? '$(cloud) DokuWiki' : '$(file-code) DokuWiki';
            this.item.tooltip =
                mode === 'server' && server
                    ? vscode.l10n.t('Preview rendered by {0}', server.origin)
                    : vscode.l10n.t('Preview rendered by the built-in renderer');
            this.item.show();
        });
    }

    /** Removes the item. */
    public dispose(): void {
        for (const disposable of this.disposables) {
            disposable.dispose();
        }
    }
}

/**
 * Switches a document to DokuWiki if it matches one of the glob patterns of
 * the `dokuwiki.filePatterns` setting.
 *
 * @param document A document that was opened.
 */
function applyFilePatterns(document: vscode.TextDocument): void {
    if (document.languageId === 'dokuwiki' || document.uri.scheme === 'git') {
        return;
    }
    const patterns = vscode.workspace.getConfiguration('dokuwiki', document.uri).get<string[]>('filePatterns', []);
    if (patterns.some((pattern) => vscode.languages.match({ pattern }, document) > 0)) {
        void vscode.languages.setTextDocumentLanguage(document, 'dokuwiki');
    }
}

/** Deactivates the extension; all resources are released via the context. */
export function deactivate(): void {
    // Nothing to do: disposables are registered in context.subscriptions.
}
