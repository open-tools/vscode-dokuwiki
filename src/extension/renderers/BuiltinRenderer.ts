import * as vscode from 'vscode';
import { DEFAULT_SMILEYS, renderXhtml, type RenderOptions } from '../../parser';
import { lineOf, parseDocument } from '../documentModel';
import { highlightCode } from '../highlight';
import type { WikiContext } from '../WikiContext';
import { fileExists } from '../wiki';
import type { RenderContext, Renderer, RenderResult } from './Renderer';

/** Smiley image files bundled with the extension (DokuWiki's default set). */
const BUNDLED_SMILEYS = new Set(Object.values(DEFAULT_SMILEYS));

/** Renders pages with the bundled TypeScript parser; needs no server. */
export class BuiltinRenderer implements Renderer {
    /**
     * @param extensionUri Root of the extension, for bundled resources such as smileys.
     * @param wiki The wiki context service, for locations and the wiki configuration.
     */
    public constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly wiki: WikiContext,
    ) {}

    /**
     * Renders the document with the built-in parser. Rendering runs twice:
     * the first pass collects the pages and media files the page refers to,
     * whose existence is then checked, so the second pass can mark missing
     * targets like DokuWiki does. Block elements carry `data-line`
     * attributes with their source line for scroll synchronisation.
     *
     * @param document The document to render, with its current, possibly unsaved, text.
     * @param context The webview the result is displayed in.
     * @returns The rendered result.
     */
    public async render(document: vscode.TextDocument, context: RenderContext): Promise<RenderResult> {
        const { location: wiki, config } = await this.wiki.get(document.uri);
        const { calls, lineStarts } = parseDocument(document, config);
        const settings = vscode.workspace.getConfiguration('dokuwiki.preview', document.uri);
        const pages = new Set<string>();
        const media = new Set<string>();
        const options: RenderOptions = {
            config,
            pageId: wiki.pageId,
            toc: settings.get<boolean>('showToc', true),
            sourcePositions: true,
            highlight: highlightCode,
            pageUrl: (id, params) => `?id=${encodeURIComponent(id)}${params ? `&${params}` : ''}`,
            mediaUrl: (id) => {
                const file = wiki.mediaFile(id);
                return file ? context.webview.asWebviewUri(file).toString() : undefined;
            },
            smileyUrl: (file) => {
                const root = BUNDLED_SMILEYS.has(file)
                    ? vscode.Uri.joinPath(this.extensionUri, 'media', 'smileys')
                    : wiki.smileyRoot;
                return root ? context.webview.asWebviewUri(vscode.Uri.joinPath(root, file)).toString() : file;
            },
            labels: {
                toc: vscode.l10n.t('Table of Contents'),
                download: vscode.l10n.t('Download Snippet'),
                pluginSyntax: vscode.l10n.t('Plugin syntax (not rendered in the preview)'),
                pluginTag: vscode.l10n.t('Plugin tag (its effect is not shown in the preview)'),
                rssFeed: vscode.l10n.t('RSS feed (not loaded in the preview)'),
            },
        };
        let html: string;
        if (wiki.pagesRoot) {
            renderXhtml(calls, {
                ...options,
                pageExists: (id) => (pages.add(id), true),
                mediaExists: (id) => (media.add(id), true),
            });
            const [existingPages, existingMedia] = await Promise.all([
                existingIds(pages, (id) => wiki.pageFile(id)),
                existingIds(media, (id) => wiki.mediaFile(id)),
            ]);
            html = renderXhtml(calls, {
                ...options,
                pageExists: (id) => existingPages.has(id),
                mediaExists: (id) => existingMedia.has(id),
            });
        } else {
            html = renderXhtml(calls, options);
        }
        return {
            html: html.replace(/ data-pos="(\d+)"/g, (_, pos: string) => ` data-line="${lineOf(lineStarts, Number(pos))}"`),
        };
    }
}

/**
 * Returns the IDs whose files exist.
 *
 * @param ids The IDs to check.
 * @param toFile Maps an ID to its file.
 * @returns The subset of existing IDs.
 */
async function existingIds(ids: Set<string>, toFile: (id: string) => vscode.Uri | undefined): Promise<Set<string>> {
    const checks = await Promise.all([...ids].map(async (id) => [id, await fileExists(toFile(id))] as const));
    return new Set(checks.filter(([, exists]) => exists).map(([id]) => id));
}
