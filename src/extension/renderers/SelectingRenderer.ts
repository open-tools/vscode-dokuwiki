import * as vscode from 'vscode';
import type { BuiltinRenderer } from './BuiltinRenderer';
import { RemoteRenderError, serverSettings, tokenKey, type RemoteRenderer } from './RemoteRenderer';
import type { RenderContext, Renderer, RenderResult } from './Renderer';

/** Values of the `dokuwiki.preview.renderer` setting. */
export type RendererMode = 'auto' | 'builtin' | 'server';

/**
 * Returns the renderer mode configured for a document.
 *
 * @param uri The document.
 * @returns The mode.
 */
export function rendererMode(uri: vscode.Uri | undefined): RendererMode {
    const mode = vscode.workspace.getConfiguration('dokuwiki.preview', uri).get<string>('renderer', 'auto');
    return mode === 'builtin' || mode === 'server' ? mode : 'auto';
}

/**
 * Chooses the renderer per document from the `dokuwiki.preview.renderer`
 * setting: `builtin`, `server`, or `auto`, which uses the server when a URL
 * and a token are configured and falls back to the built-in renderer if
 * the server cannot render the page.
 */
export class SelectingRenderer implements Renderer {
    /**
     * @param builtin The bundled renderer.
     * @param remote The server renderer.
     * @param secrets Where the API tokens are stored.
     */
    public constructor(
        private readonly builtin: BuiltinRenderer,
        private readonly remote: RemoteRenderer,
        private readonly secrets: vscode.SecretStorage,
    ) {}

    /**
     * Tells which renderer a document's preview uses.
     *
     * @param uri The document.
     * @returns `server` if the server renderer is tried first, otherwise `builtin`.
     */
    public async effectiveMode(uri: vscode.Uri | undefined): Promise<'builtin' | 'server'> {
        const mode = rendererMode(uri);
        if (mode !== 'auto') {
            return mode;
        }
        const server = serverSettings(uri);
        return server && vscode.workspace.isTrusted && (await this.secrets.get(tokenKey(server.origin))) ? 'server' : 'builtin';
    }

    /** @inheritdoc */
    public async render(document: vscode.TextDocument, context: RenderContext): Promise<RenderResult> {
        if ((await this.effectiveMode(document.uri)) === 'builtin') {
            return this.builtin.render(document, context);
        }
        if (rendererMode(document.uri) === 'server') {
            return this.remote.render(document, context);
        }
        try {
            return await this.remote.render(document, context);
        } catch (error) {
            if (!(error instanceof RemoteRenderError)) {
                throw error;
            }
            const result = await this.builtin.render(document, context);
            return {
                ...result,
                notice: vscode.l10n.t('{0} Showing the built-in preview instead.', error.message),
                noticeActions: error.actions,
            };
        }
    }
}
