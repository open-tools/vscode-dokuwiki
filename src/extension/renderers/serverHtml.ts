import { lineOf, lineStarts } from '../documentModel';

/**
 * Post-processing of the XHTML a DokuWiki server returns for the preview.
 * Kept free of `vscode` imports so it can be unit-tested.
 */

/**
 * Prepares server output for the preview:
 * - relative URLs become absolute URLs on the server;
 * - links to pages and media get the `data-wiki-id` / `data-media-id`
 *   attributes the preview uses for navigation;
 * - headings get the `data-line` of their source line, taken from the byte
 *   ranges of DokuWiki's section edit markers or, for headings without a
 *   marker, from the anchor IDs of the headings found by the built-in parser.
 *
 * @param html The XHTML returned by the server.
 * @param base The server's base URL.
 * @param text The rendered (normalised) page text.
 * @param anchorLines Source lines of headings by anchor ID, from the built-in parser.
 * @returns The prepared HTML.
 */
export function postProcess(html: string, base: string, text: string, anchorLines = new Map<string, number>()): string {
    const headingLines = sectionLines(html, text);
    return html
        .replace(/<!-- EDIT\{.*?\} -->/g, '')
        .replace(/<a ([^>]*)>/g, (tag: string, attributes: string) => `<a ${linkAttributes(attributes)}>`)
        .replace(/\b(href|src)="([^"]*)"/g, (match: string, name: string, value: string) => {
            if (/^(#|[a-z][a-z0-9+.-]*:)/i.test(value)) {
                return match;
            }
            try {
                return `${name}="${new URL(value.replace(/&amp;/g, '&'), base).toString().replace(/&/g, '&amp;')}"`;
            } catch {
                return match;
            }
        })
        .replace(/<(h[1-6])([^>]*)>/g, (match: string, tag: string, attributes: string) => {
            const secid = /\bclass="sectionedit(\d+)"/.exec(attributes)?.[1];
            const anchor = /\bid="([^"]*)"/.exec(attributes)?.[1];
            const line =
                (secid !== undefined ? headingLines.get(secid) : undefined) ??
                (anchor !== undefined ? anchorLines.get(anchor) : undefined);
            return line === undefined ? match : `<${tag} data-line="${line}"${attributes}>`;
        });
}

/**
 * Adds navigation attributes to the attributes of a link: wiki links carry
 * their page ID in `title`, media links their media ID.
 *
 * @param attributes The attributes of an `<a>` tag.
 * @returns The attributes, possibly extended.
 */
function linkAttributes(attributes: string): string {
    const title = /\btitle="([^"]*)"/.exec(attributes)?.[1];
    const cls = /\bclass="([^"]*)"/.exec(attributes)?.[1] ?? '';
    if (title === undefined) {
        return attributes;
    }
    if (/\bwikilink[12]\b/.test(cls) && !attributes.includes('data-wiki-id=')) {
        const hash = /\bhref="[^"#]*#([^"]*)"/.exec(attributes)?.[1];
        return `${attributes} data-wiki-id="${title}"${hash ? ` data-wiki-section="${hash}"` : ''}`;
    }
    if (/\bmedia\b/.test(cls) && /\bhref="[^"]*(_detail\/|detail\.php)/.test(attributes)) {
        return `${attributes} data-media-id="${title}"`;
    }
    return attributes;
}

/**
 * Maps the section IDs of the section edit markers to the source lines
 * where the sections start.
 *
 * @param html The server output.
 * @param text The rendered page text.
 * @returns Source line by section ID.
 */
function sectionLines(html: string, text: string): Map<string, number> {
    const lines = new Map<string, number>();
    const starts = lineStarts(text);
    const bytes = new TextEncoder().encode(text);
    const decoder = new TextDecoder();
    for (const [, json] of html.matchAll(/<!-- EDIT(\{.*?\}) -->/g)) {
        try {
            const data = JSON.parse(json.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as { secid?: number; range?: string };
            const byteStart = Number.parseInt(data.range ?? '', 10) - 1;
            if (data.secid !== undefined && byteStart >= 0) {
                // the range counts UTF-8 bytes; convert it to a character offset
                const offset = decoder.decode(bytes.subarray(0, byteStart)).length;
                lines.set(String(data.secid), lineOf(starts, offset));
            }
        } catch {
            // ignore malformed markers
        }
    }
    return lines;
}
