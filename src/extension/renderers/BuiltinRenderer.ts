import * as vscode from 'vscode';
import { parse, renderXhtml, type RenderOptions } from '../../parser';
import { highlightCode } from '../highlight';
import { fileExists, WikiLocation } from '../wiki';
import type { RenderContext, Renderer, RenderResult } from './Renderer';

/** Renders pages with the bundled TypeScript parser; needs no server. */
export class BuiltinRenderer implements Renderer {
    /**
     * @param extensionUri Root of the extension, for bundled resources such as smileys.
     */
    public constructor(private readonly extensionUri: vscode.Uri) {}

    /**
     * Renders the given source text with the built-in parser. Rendering runs
     * twice: the first pass collects the pages and media files the page
     * refers to, whose existence is then checked in the workspace, so the
     * second pass can mark missing targets like DokuWiki does.
     *
     * @param text The current, possibly unsaved, page source.
     * @param document The document the text belongs to.
     * @param context The webview the result is displayed in.
     * @returns The rendered result.
     */
    public async render(text: string, document: vscode.TextDocument, context: RenderContext): Promise<RenderResult> {
        const wiki = WikiLocation.of(document.uri);
        const calls = parse(text);
        const pages = new Set<string>();
        const media = new Set<string>();
        const options: RenderOptions = {
            pageId: wiki.pageId,
            toc: true,
            sourcePositions: true,
            highlight: highlightCode,
            pageUrl: (id, params) => `?id=${encodeURIComponent(id)}${params ? `&${params}` : ''}`,
            mediaUrl: (id) => {
                const file = wiki.mediaFile(id);
                return file ? context.webview.asWebviewUri(file).toString() : undefined;
            },
            smileyUrl: (file) =>
                context.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'smileys', file)).toString(),
            labels: {
                toc: vscode.l10n.t('Table of Contents'),
                download: vscode.l10n.t('Download Snippet'),
                pluginSyntax: vscode.l10n.t('Plugin syntax (not rendered in the preview)'),
                rssFeed: vscode.l10n.t('RSS feed (not loaded in the preview)'),
            },
        };
        if (!wiki.pagesRoot) {
            return { html: renderXhtml(calls, options) };
        }
        renderXhtml(calls, {
            ...options,
            pageExists: (id) => (pages.add(id), true),
            mediaExists: (id) => (media.add(id), true),
        });
        const [existingPages, existingMedia] = await Promise.all([
            existingIds(pages, (id) => wiki.pageFile(id)),
            existingIds(media, (id) => wiki.mediaFile(id)),
        ]);
        return {
            html: renderXhtml(calls, {
                ...options,
                pageExists: (id) => existingPages.has(id),
                mediaExists: (id) => existingMedia.has(id),
            }),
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
