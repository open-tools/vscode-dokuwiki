import * as vscode from 'vscode';
import { resolvePageId, sectionID } from '../parser';
import { lineOf, parseDocument } from './documentModel';
import type { WikiContext } from './WikiContext';
import { fileExists } from './wiki';

/** Arguments of the `dokuwiki.openPage` command. */
export interface OpenPageArgs {
    /** URI (as a string) of the page containing the link. */
    source: string;
    /** The link target as written, possibly relative and with `#section`. */
    target: string;
}

/**
 * Resolves a page link to a clean page ID. Namespace links (`ns:`) depend
 * on which pages exist, so the candidates are checked in the workspace.
 *
 * @param wiki The wiki context service.
 * @param source The page containing the link.
 * @param target The link target as written.
 * @returns The page ID and the section anchor (`''` if none), or `undefined` outside a wiki.
 */
export async function resolvePageLink(
    wiki: WikiContext,
    source: vscode.Uri,
    target: string,
): Promise<{ id: string; section: string } | undefined> {
    const { location, config } = await wiki.get(source);
    if (!location.pagesRoot) {
        return undefined;
    }
    const raw = target.replace(/\?[^#]*/, '');
    const candidates: string[] = [];
    resolvePageId(raw, location.pageId, config.startPage, (id) => (candidates.push(id), false));
    const existing = new Set<string>();
    await Promise.all(
        candidates.map(async (id) => {
            if (await fileExists(location.pageFile(id))) {
                existing.add(id);
            }
        }),
    );
    const resolved = resolvePageId(raw, location.pageId, config.startPage, (id) => existing.has(id));
    const hash = resolved.indexOf('#');
    return hash >= 0
        ? { id: resolved.slice(0, hash), section: sectionID(resolved.slice(hash + 1), null) }
        : { id: resolved, section: '' };
}

/**
 * Opens a wiki page in the editor. A missing page opens as a new, unsaved
 * file at its future location. If a section is given, the editor scrolls
 * to its heading.
 *
 * @param wiki The wiki context service.
 * @param source The page the navigation starts from.
 * @param id The clean page ID.
 * @param section The anchor ID of a heading, or `''`.
 * @param viewColumn The editor group to open the page in.
 */
export async function openWikiPage(
    wiki: WikiContext,
    source: vscode.Uri,
    id: string,
    section: string,
    viewColumn?: vscode.ViewColumn,
): Promise<void> {
    const { location } = await wiki.get(source);
    const file = id === location.pageId ? source : location.pageFile(id);
    if (!file) {
        return;
    }
    const target = file === source || (await fileExists(file)) ? file : file.with({ scheme: 'untitled' });
    const editor = await vscode.window.showTextDocument(target, { viewColumn });
    if (section !== '') {
        await revealSection(wiki, editor, section);
    }
}

/**
 * Scrolls an editor to the heading with the given anchor ID.
 *
 * @param wiki The wiki context service.
 * @param editor The editor showing a DokuWiki page.
 * @param section The anchor ID of the heading.
 */
export async function revealSection(wiki: WikiContext, editor: vscode.TextEditor, section: string): Promise<void> {
    const { config } = await wiki.get(editor.document.uri);
    const parsed = parseDocument(editor.document, config);
    const heading = parsed.outline.headings.find((candidate) => candidate.anchor === section);
    if (heading) {
        const line = editor.document.lineAt(lineOf(parsed.lineStarts, heading.start)).range;
        editor.selection = new vscode.Selection(line.start, line.start);
        editor.revealRange(line, vscode.TextEditorRevealType.AtTop);
    }
}
