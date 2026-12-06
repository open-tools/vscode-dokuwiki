import * as vscode from 'vscode';

/** How DokuWiki encodes page and media IDs in file names (`fnencode`). */
export type FileNameEncoding = 'url' | 'utf-8';

/** Options of {@link WikiLocation.of}. */
export interface WikiLocationOptions {
    /** The `pages` folder, overriding the detection from the document path. */
    pagesRoot?: vscode.Uri;
    /** The file name encoding of the wiki; defaults to DokuWiki's `url`. */
    fileNameEncoding?: FileNameEncoding;
}

/**
 * Locates a DokuWiki page inside its wiki data folder and maps page and
 * media IDs to files. A page is any file below a folder named `pages`; the
 * media files are expected in the sibling folder `media`, and the
 * configuration in the `conf` folder of the wiki root (DokuWiki's standard
 * layout `<root>/conf`, `<root>/data/pages`, `<root>/data/media`).
 */
export class WikiLocation {
    /**
     * @param pagesRoot The `pages` folder, or `undefined` for files outside a wiki.
     * @param pageId ID of the page, `''` if unknown.
     * @param fileNameEncoding How IDs are encoded in file names.
     */
    private constructor(
        public readonly pagesRoot: vscode.Uri | undefined,
        public readonly pageId: string,
        private readonly fileNameEncoding: FileNameEncoding,
    ) {}

    /** @returns The `media` folder next to the `pages` folder, if the page is in a wiki. */
    public get mediaRoot(): vscode.Uri | undefined {
        return this.pagesRoot ? vscode.Uri.joinPath(this.pagesRoot, '..', 'media') : undefined;
    }

    /** @returns The wiki installation folder (two levels above `pages`), if the page is in a wiki. */
    public get wikiRoot(): vscode.Uri | undefined {
        return this.pagesRoot ? vscode.Uri.joinPath(this.pagesRoot, '..', '..') : undefined;
    }

    /** @returns The wiki's `conf` folder, if the page is in a wiki. */
    public get confRoot(): vscode.Uri | undefined {
        const root = this.wikiRoot;
        return root ? vscode.Uri.joinPath(root, 'conf') : undefined;
    }

    /** @returns The wiki's smiley image folder, if the page is in a wiki. */
    public get smileyRoot(): vscode.Uri | undefined {
        const root = this.wikiRoot;
        return root ? vscode.Uri.joinPath(root, 'lib', 'images', 'smileys') : undefined;
    }

    /**
     * Determines the wiki location of a document.
     *
     * @param uri The document's URI.
     * @param options A configured `pages` folder and the file name encoding.
     * @returns The location; without a `pages` folder the page ID is empty.
     */
    public static of(uri: vscode.Uri, options: WikiLocationOptions = {}): WikiLocation {
        const encoding = options.fileNameEncoding ?? 'url';
        const segments = uri.path.split('/');
        const configured = options.pagesRoot?.path.replace(/\/+$/, '');
        const rootLength =
            configured !== undefined && options.pagesRoot?.scheme === uri.scheme && uri.path.startsWith(`${configured}/`)
                ? configured.split('/').length
                : segments.lastIndexOf('pages') + 1;
        if (rootLength <= 0 || rootLength >= segments.length) {
            return new WikiLocation(undefined, '', encoding);
        }
        const pagesRoot = uri.with({ path: segments.slice(0, rootLength).join('/'), query: '', fragment: '' });
        const pageId = segments
            .slice(rootLength)
            .map((segment) => safeDecode(segment))
            .join(':')
            .replace(/\.txt$/, '');
        return new WikiLocation(pagesRoot, pageId, encoding);
    }

    /**
     * Converts a file below a root folder back into an ID.
     *
     * @param root The `pages` or `media` folder.
     * @param file A file below the root.
     * @param suffix File extension to strip, such as `.txt`.
     * @returns The ID, or `undefined` if the file is not below the root.
     */
    public static idOf(root: vscode.Uri, file: vscode.Uri, suffix = ''): string | undefined {
        const prefix = `${root.path.replace(/\/+$/, '')}/`;
        if (!file.path.startsWith(prefix) || !file.path.endsWith(suffix)) {
            return undefined;
        }
        return file.path
            .slice(prefix.length, file.path.length - suffix.length)
            .split('/')
            .map((segment) => safeDecode(segment))
            .join(':');
    }

    /**
     * Returns the file of a page.
     *
     * @param id A clean page ID.
     * @returns The `.txt` file, or `undefined` outside a wiki.
     */
    public pageFile(id: string): vscode.Uri | undefined {
        return this.pagesRoot ? vscode.Uri.joinPath(this.pagesRoot, ...this.encodePath(id, '.txt')) : undefined;
    }

    /**
     * Returns the file of a media item.
     *
     * @param id A clean media ID.
     * @returns The media file, or `undefined` outside a wiki.
     */
    public mediaFile(id: string): vscode.Uri | undefined {
        const root = this.mediaRoot;
        return root ? vscode.Uri.joinPath(root, ...this.encodePath(id, '')) : undefined;
    }

    /**
     * Splits an ID into path segments. Non-ASCII characters are URL-encoded
     * as DokuWiki does by default (`fnencode` = `url`), unless the wiki
     * stores UTF-8 file names.
     *
     * @param id A clean page or media ID.
     * @param suffix File extension to append to the last segment.
     * @returns The path segments.
     */
    private encodePath(id: string, suffix: string): string[] {
        const segments = id
            .split(':')
            .map((segment) =>
                this.fileNameEncoding === 'url' ? segment.replace(/[^\x00-\x7f]/g, (c) => encodeURIComponent(c)) : segment,
            );
        segments[segments.length - 1] += suffix;
        return segments;
    }
}

/**
 * Decodes a URL-encoded file name segment, keeping it unchanged if invalid.
 *
 * @param segment The file or folder name.
 * @returns The decoded name.
 */
function safeDecode(segment: string): string {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
}

/**
 * Checks whether a file exists.
 *
 * @param uri The file to check.
 * @returns Whether `stat` succeeds.
 */
export async function fileExists(uri: vscode.Uri | undefined): Promise<boolean> {
    if (!uri) {
        return false;
    }
    try {
        await vscode.workspace.fs.stat(uri);
        return true;
    } catch {
        return false;
    }
}
