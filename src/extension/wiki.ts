import * as vscode from 'vscode';

/**
 * Locates a DokuWiki page inside its wiki data folder and maps page and
 * media IDs to files. A page is any file below a folder named `pages`; the
 * media files are expected in the sibling folder `media` (DokuWiki's
 * standard `data/pages` / `data/media` layout).
 */
export class WikiLocation {
    /**
     * @param pagesRoot The `pages` folder, or `undefined` for files outside a wiki.
     * @param pageId ID of the page, `''` if unknown.
     */
    private constructor(
        public readonly pagesRoot: vscode.Uri | undefined,
        public readonly pageId: string,
    ) {}

    /** @returns The `media` folder next to the `pages` folder, if the page is in a wiki. */
    public get mediaRoot(): vscode.Uri | undefined {
        return this.pagesRoot ? vscode.Uri.joinPath(this.pagesRoot, '..', 'media') : undefined;
    }

    /**
     * Determines the wiki location of a document.
     *
     * @param uri The document's URI.
     * @returns The location; without a `pages` folder the page ID is empty.
     */
    public static of(uri: vscode.Uri): WikiLocation {
        const segments = uri.path.split('/');
        const index = segments.lastIndexOf('pages');
        if (index < 0 || index === segments.length - 1) {
            return new WikiLocation(undefined, '');
        }
        const pagesRoot = uri.with({ path: segments.slice(0, index + 1).join('/'), query: '', fragment: '' });
        const pageId = segments
            .slice(index + 1)
            .map((segment) => safeDecode(segment))
            .join(':')
            .replace(/\.txt$/, '');
        return new WikiLocation(pagesRoot, pageId);
    }

    /**
     * Returns the file of a page.
     *
     * @param id A clean page ID.
     * @returns The `.txt` file, or `undefined` outside a wiki.
     */
    public pageFile(id: string): vscode.Uri | undefined {
        return this.pagesRoot ? vscode.Uri.joinPath(this.pagesRoot, ...encodePath(id, '.txt')) : undefined;
    }

    /**
     * Returns the file of a media item.
     *
     * @param id A clean media ID.
     * @returns The media file, or `undefined` outside a wiki.
     */
    public mediaFile(id: string): vscode.Uri | undefined {
        const root = this.mediaRoot;
        return root ? vscode.Uri.joinPath(root, ...encodePath(id, '')) : undefined;
    }
}

/**
 * Splits an ID into path segments, encoding non-ASCII characters the way
 * DokuWiki stores file names by default (`fnencode` = `url`).
 *
 * @param id A clean page or media ID.
 * @param suffix File extension to append to the last segment.
 * @returns The path segments.
 */
function encodePath(id: string, suffix: string): string[] {
    const segments = id.split(':').map((segment) => segment.replace(/[^\x00-\x7f]/g, (c) => encodeURIComponent(c)));
    segments[segments.length - 1] += suffix;
    return segments;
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
