import * as vscode from 'vscode';
import { getNS, resolveMediaId, type OutlineHeading } from '../parser';
import { lineOf, parseDocument, type ParsedDocument } from './documentModel';
import { resolvePageLink, type OpenPageArgs } from './navigation';
import type { WikiContext } from './WikiContext';
import { WikiLocation } from './wiki';

/** The documents the providers apply to. */
const SELECTOR: vscode.DocumentSelector = { language: 'dokuwiki' };

/** Most files listed per folder tree for completion, to stay fast in huge wikis. */
const MAX_LISTED_FILES = 20000;

/**
 * Registers the language features: outline, folding, document links and
 * completion of page IDs, media IDs and section anchors.
 *
 * @param wiki The wiki context service.
 * @returns The registrations.
 */
export function registerProviders(wiki: WikiContext): vscode.Disposable[] {
    const files = new FileLister();
    return [
        files,
        vscode.languages.registerDocumentSymbolProvider(SELECTOR, new SymbolProvider(wiki), { label: 'DokuWiki' }),
        vscode.languages.registerFoldingRangeProvider(SELECTOR, new FoldingProvider(wiki)),
        vscode.languages.registerDocumentLinkProvider(SELECTOR, new LinkProvider(wiki)),
        vscode.languages.registerCompletionItemProvider(SELECTOR, new CompletionProvider(wiki, files), '[', ':', '{', '#'),
    ];
}

/**
 * Parses a document with its wiki's configuration.
 *
 * @param wiki The wiki context service.
 * @param document The document.
 * @returns The parse result.
 */
async function parsed(wiki: WikiContext, document: vscode.TextDocument): Promise<ParsedDocument> {
    return parseDocument(document, (await wiki.get(document.uri)).config);
}

/**
 * Converts an offset of the normalised text into a document position.
 *
 * @param doc The parse result.
 * @param offset The offset.
 * @returns The position.
 */
function positionOf(doc: ParsedDocument, offset: number): vscode.Position {
    const line = lineOf(doc.lineStarts, offset);
    return new vscode.Position(line, offset - doc.lineStarts[line]);
}

/**
 * Returns the offset where the section of a heading ends: before the next
 * heading of the same or a higher level, or at the end of the document.
 *
 * @param headings All headings in document order.
 * @param index Index of the heading.
 * @param textEnd Offset of the end of the document.
 * @returns The end offset (exclusive).
 */
function sectionEnd(headings: OutlineHeading[], index: number, textEnd: number): number {
    for (let i = index + 1; i < headings.length; i++) {
        if (headings[i].level <= headings[index].level) {
            return headings[i].start;
        }
    }
    return textEnd;
}

/** Shows the headings in the outline, breadcrumbs and "Go to Symbol". */
class SymbolProvider implements vscode.DocumentSymbolProvider {
    /**
     * @param wiki The wiki context service.
     */
    public constructor(private readonly wiki: WikiContext) {}

    /** @inheritdoc */
    public async provideDocumentSymbols(document: vscode.TextDocument): Promise<vscode.DocumentSymbol[]> {
        const doc = await parsed(this.wiki, document);
        const headings = doc.outline.headings;
        const textEnd = doc.lineStarts[doc.lineStarts.length - 1] + document.lineAt(document.lineCount - 1).text.length;
        const roots: vscode.DocumentSymbol[] = [];
        const stack: { level: number; symbol: vscode.DocumentSymbol }[] = [];
        headings.forEach((heading, index) => {
            const end = Math.max(heading.end, sectionEnd(headings, index, textEnd) - 1);
            const symbol = new vscode.DocumentSymbol(
                heading.title,
                '',
                vscode.SymbolKind.String,
                new vscode.Range(positionOf(doc, heading.start), positionOf(doc, end)),
                new vscode.Range(positionOf(doc, heading.start), positionOf(doc, heading.end)),
            );
            while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
                stack.pop();
            }
            (stack.length > 0 ? stack[stack.length - 1].symbol.children : roots).push(symbol);
            stack.push({ level: heading.level, symbol });
        });
        return roots;
    }
}

/** Folds sections, code blocks, tables, lists and quotes. */
class FoldingProvider implements vscode.FoldingRangeProvider {
    /**
     * @param wiki The wiki context service.
     */
    public constructor(private readonly wiki: WikiContext) {}

    /** @inheritdoc */
    public async provideFoldingRanges(document: vscode.TextDocument): Promise<vscode.FoldingRange[]> {
        const doc = await parsed(this.wiki, document);
        const headings = doc.outline.headings;
        const ranges: vscode.FoldingRange[] = [];
        headings.forEach((heading, index) => {
            const start = lineOf(doc.lineStarts, heading.start);
            let end = lineOf(doc.lineStarts, sectionEnd(headings, index, Number.MAX_SAFE_INTEGER) - 1);
            while (end > start && document.lineAt(end).isEmptyOrWhitespace) {
                end--;
            }
            if (end > start) {
                ranges.push(new vscode.FoldingRange(start, end, vscode.FoldingRangeKind.Region));
            }
        });
        for (const block of doc.outline.blocks) {
            const start = lineOf(doc.lineStarts, block.start);
            const end = lineOf(doc.lineStarts, block.end);
            if (end > start) {
                ranges.push(new vscode.FoldingRange(start, end));
            }
        }
        return ranges;
    }
}

/** Makes page links, section links and media references Ctrl+clickable. */
class LinkProvider implements vscode.DocumentLinkProvider {
    /**
     * @param wiki The wiki context service.
     */
    public constructor(private readonly wiki: WikiContext) {}

    /** @inheritdoc */
    public async provideDocumentLinks(document: vscode.TextDocument): Promise<vscode.DocumentLink[]> {
        const { location, config } = await this.wiki.get(document.uri);
        const doc = parseDocument(document, config);
        const links: vscode.DocumentLink[] = [];
        for (const link of doc.outline.links) {
            const range = new vscode.Range(positionOf(doc, link.start), positionOf(doc, link.end));
            if (link.kind === 'media') {
                const file = location.mediaFile(resolveMediaId(link.target, location.pageId));
                if (file) {
                    links.push(new vscode.DocumentLink(range, file));
                }
                continue;
            }
            if (link.kind === 'page' && /^[a-z][a-z0-9+.-]*:\/\//i.test(link.target)) {
                continue; // external URLs are linked by the editor itself
            }
            const args: OpenPageArgs = {
                source: document.uri.toString(),
                target: link.kind === 'section' ? `#${link.target}` : link.target,
            };
            const command = vscode.Uri.parse(`command:dokuwiki.openPage?${encodeURIComponent(JSON.stringify([args]))}`);
            const item = new vscode.DocumentLink(range, command);
            item.tooltip = link.kind === 'section' ? vscode.l10n.t('Go to section') : vscode.l10n.t('Open page');
            links.push(item);
        }
        return links;
    }
}

/** Completes page IDs after `[[`, media IDs after `{{` and section anchors after `#`. */
class CompletionProvider implements vscode.CompletionItemProvider {
    /**
     * @param wiki The wiki context service.
     * @param files Lists the pages and media of a wiki.
     */
    public constructor(
        private readonly wiki: WikiContext,
        private readonly files: FileLister,
    ) {}

    /** @inheritdoc */
    public async provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
    ): Promise<vscode.CompletionItem[] | undefined> {
        const before = document.lineAt(position.line).text.slice(0, position.character);
        const section = /\[\[([^\]|#[]*)#([^\]|#]*)$/.exec(before);
        if (section) {
            return this.sections(document, position, section[1], section[2].length);
        }
        const page = /\[\[\s*([^\]|#[{}]*)$/.exec(before);
        if (page) {
            return this.ids(document, position, page[1], 'pages');
        }
        const media = /\{\{\s*([^}|?{\s]*)$/.exec(before);
        if (media) {
            return this.ids(document, position, media[1], 'media');
        }
        return undefined;
    }

    /**
     * Completes the IDs of all pages or media files of the wiki.
     *
     * @param document The document being edited.
     * @param position The cursor position.
     * @param typed The ID text typed so far.
     * @param kind Pages or media.
     * @returns The completion items.
     */
    private async ids(
        document: vscode.TextDocument,
        position: vscode.Position,
        typed: string,
        kind: 'pages' | 'media',
    ): Promise<vscode.CompletionItem[] | undefined> {
        const { location } = await this.wiki.get(document.uri);
        const root = kind === 'pages' ? location.pagesRoot : location.mediaRoot;
        if (!root) {
            return undefined;
        }
        const ns = getNS(location.pageId) || '';
        const range = new vscode.Range(position.translate(0, -typed.length), position);
        const ids = await this.files.list(root, kind === 'pages' ? '.txt' : '');
        return ids.map((id) => {
            // IDs without a colon are relative to the current namespace in DokuWiki
            const insert = ns !== '' && !id.includes(':') ? `:${id}` : id;
            const item = new vscode.CompletionItem(
                insert,
                kind === 'pages' ? vscode.CompletionItemKind.File : vscode.CompletionItemKind.Reference,
            );
            item.range = range;
            item.sortText = `${(getNS(id) || '') === ns ? '0' : '1'}${id}`;
            return item;
        });
    }

    /**
     * Completes the section anchors of the current or the linked page.
     *
     * @param document The document being edited.
     * @param position The cursor position.
     * @param page The page part of the link (`''` for the current page).
     * @param typedLength Length of the anchor text typed so far.
     * @returns The completion items.
     */
    private async sections(
        document: vscode.TextDocument,
        position: vscode.Position,
        page: string,
        typedLength: number,
    ): Promise<vscode.CompletionItem[] | undefined> {
        let target = document;
        if (page.trim() !== '') {
            const resolved = await resolvePageLink(this.wiki, document.uri, page.trim());
            const file = resolved ? (await this.wiki.get(document.uri)).location.pageFile(resolved.id) : undefined;
            if (!file) {
                return undefined;
            }
            try {
                target = await vscode.workspace.openTextDocument(file);
            } catch {
                return undefined;
            }
        }
        const doc = await parsed(this.wiki, target);
        const range = new vscode.Range(position.translate(0, -typedLength), position);
        return doc.outline.headings.map((heading) => {
            const item = new vscode.CompletionItem(heading.anchor, vscode.CompletionItemKind.Reference);
            item.detail = heading.title;
            item.range = range;
            return item;
        });
    }
}

/** Lists the pages or media files of a wiki, cached for a few seconds. */
class FileLister implements vscode.Disposable {
    private readonly cache = new Map<string, { time: number; ids: Promise<string[]> }>();

    /**
     * Lists the IDs of all files below a folder.
     *
     * @param root The `pages` or `media` folder.
     * @param suffix Only files with this extension are listed; it is stripped from the ID.
     * @returns The IDs.
     */
    public list(root: vscode.Uri, suffix: string): Promise<string[]> {
        const key = `${root.toString()}|${suffix}`;
        const cached = this.cache.get(key);
        if (cached && Date.now() - cached.time < 10000) {
            return cached.ids;
        }
        const ids = this.walk(root, suffix);
        this.cache.set(key, { time: Date.now(), ids });
        return ids;
    }

    /**
     * Walks a folder tree breadth-first.
     *
     * @param root The folder.
     * @param suffix The file extension to list.
     * @returns The IDs of the files found.
     */
    private async walk(root: vscode.Uri, suffix: string): Promise<string[]> {
        const ids: string[] = [];
        const queue = [root];
        while (queue.length > 0 && ids.length < MAX_LISTED_FILES) {
            const folder = queue.shift() as vscode.Uri;
            let entries: [string, vscode.FileType][];
            try {
                entries = await vscode.workspace.fs.readDirectory(folder);
            } catch {
                continue;
            }
            for (const [name, type] of entries) {
                const uri = vscode.Uri.joinPath(folder, name);
                if (type & vscode.FileType.Directory) {
                    queue.push(uri);
                } else if (name.endsWith(suffix) && !name.startsWith('.')) {
                    const id = WikiLocation.idOf(root, uri, suffix);
                    if (id !== undefined) {
                        ids.push(id);
                    }
                }
            }
        }
        return ids.sort();
    }

    /** Drops the cache. */
    public dispose(): void {
        this.cache.clear();
    }
}
