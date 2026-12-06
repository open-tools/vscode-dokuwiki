import { sectionID } from './ids';
import type { Call } from './types';

/**
 * Editor-oriented views of a parsed page: headings, links and foldable
 * blocks with their source ranges. Offsets refer to the page text after
 * line-end normalisation (`\r\n` → `\n`), which keeps line and column
 * numbers identical to the original text.
 */

/** A heading of the page. */
export interface OutlineHeading {
    /** The heading text. */
    title: string;
    /** DokuWiki's level: 1 (`======`) to 5 (`==`). */
    level: number;
    /** The anchor ID DokuWiki generates for the heading. */
    anchor: string;
    /** Offset of the heading line. */
    start: number;
    /** Offset of the end of the heading line. */
    end: number;
}

/** A reference to another page, a section or a media file. */
export interface OutlineLink {
    /** What the link points to. */
    kind: 'page' | 'section' | 'media';
    /** The target as written: a page ID (possibly relative, with `#section`), section or media ID. */
    target: string;
    /** Offset of the target text. */
    start: number;
    /** Offset after the target text. */
    end: number;
}

/** A multi-line block that can be folded. */
export interface OutlineBlock {
    /** Offset of the first line of the block. */
    start: number;
    /** Offset of the last character of the block. */
    end: number;
}

/** Everything {@link extractOutline} finds. */
export interface Outline {
    headings: OutlineHeading[];
    links: OutlineLink[];
    blocks: OutlineBlock[];
}

/**
 * Normalises line ends like the parser does.
 *
 * @param text The page text.
 * @returns The text the call offsets refer to.
 */
export function normalizeLineEnds(text: string): string {
    return text.replace(/\r\n?/g, '\n');
}

/**
 * Extracts headings, links and foldable blocks from the parser's calls.
 *
 * @param calls The calls of the page.
 * @param text The normalised page text (see {@link normalizeLineEnds}).
 * @returns The outline.
 */
export function extractOutline(calls: Call[], text: string): Outline {
    const outline: Outline = { headings: [], links: [], blocks: [] };
    const anchors: string[] = [];
    const open: number[] = [];
    const walk = (list: Call[]): void => {
        for (const [name, args, pos] of list) {
            switch (name) {
                case 'nest':
                    walk(args[0] as Call[]);
                    break;
                case 'header': {
                    const lineEnd = text.indexOf('\n', pos);
                    outline.headings.push({
                        title: args[0] as string,
                        level: args[1] as number,
                        anchor: sectionID(args[0] as string, anchors),
                        start: pos,
                        end: lineEnd < 0 ? text.length : lineEnd,
                    });
                    break;
                }
                case 'internallink':
                case 'locallink':
                    addLink(outline.links, text, pos, name === 'locallink' ? 'section' : 'page');
                    break;
                case 'internalmedia':
                    addMedia(outline.links, text, pos);
                    break;
                case 'code':
                case 'file':
                    addVerbatimBlock(outline.blocks, text, pos, name);
                    break;
                case 'table_open':
                case 'listu_open':
                case 'listo_open':
                case 'quote_open':
                    open.push(pos);
                    break;
                case 'table_close':
                case 'listu_close':
                case 'listo_close':
                case 'quote_close': {
                    const start = open.pop();
                    if (start !== undefined) {
                        outline.blocks.push({ start: lineStartOf(text, start), end: Math.max(start, trimEnd(text, pos)) });
                    }
                    break;
                }
            }
        }
    };
    walk(calls);
    return outline;
}

/**
 * Records the target of a `[[…]]` link starting at the given offset.
 *
 * @param links The list to add to.
 * @param text The normalised page text.
 * @param pos Offset of `[[`.
 * @param kind Page link or same-page section link.
 */
function addLink(links: OutlineLink[], text: string, pos: number, kind: 'page' | 'section'): void {
    if (!text.startsWith('[[', pos)) {
        return;
    }
    const close = text.indexOf(']]', pos + 2);
    if (close < 0) {
        return;
    }
    const inner = text.slice(pos + 2, close);
    const bar = inner.indexOf('|');
    const raw = bar >= 0 ? inner.slice(0, bar) : inner;
    const leading = raw.length - raw.trimStart().length;
    const target = raw.trim();
    const start = pos + 2 + leading;
    links.push({ kind, target: kind === 'section' ? target.slice(1) : target, start, end: start + target.length });
}

/**
 * Records the media ID of a `{{…}}` reference starting at the given offset.
 *
 * @param links The list to add to.
 * @param text The normalised page text.
 * @param pos Offset of `{{`.
 */
function addMedia(links: OutlineLink[], text: string, pos: number): void {
    if (!text.startsWith('{{', pos)) {
        return;
    }
    const match = /^\{\{\s*([^|?}\s]+)/.exec(text.slice(pos, pos + 1024));
    if (match) {
        const start = pos + match[0].length - match[1].length;
        links.push({ kind: 'media', target: match[1], start, end: start + match[1].length });
    }
}

/**
 * Records a `<code>` or `<file>` block starting at the given offset.
 *
 * @param blocks The list to add to.
 * @param text The normalised page text.
 * @param pos Offset inside the opening tag (the call position).
 * @param tag The tag name.
 */
function addVerbatimBlock(blocks: OutlineBlock[], text: string, pos: number, tag: string): void {
    const open = text.lastIndexOf(`<${tag}`, pos);
    const close = text.indexOf(`</${tag}>`, pos);
    if (open >= 0 && close >= 0) {
        blocks.push({ start: open, end: close + tag.length + 2 });
    }
}

/**
 * Returns the offset of the first line of a block. Block calls point at the
 * line end in front of the block, so leading line ends are skipped.
 *
 * @param text The text.
 * @param offset The call offset.
 * @returns The offset of the start of the block's first line.
 */
function lineStartOf(text: string, offset: number): number {
    while (text[offset] === '\n') {
        offset++;
    }
    return text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
}

/**
 * Moves an end offset back over trailing line ends, so a block ends on its
 * last content line.
 *
 * @param text The text.
 * @param offset The end offset.
 * @returns The offset of the last non-line-end character before it.
 */
function trimEnd(text: string, offset: number): number {
    let end = Math.min(offset, text.length);
    while (end > 0 && text[end - 1] === '\n') {
        end--;
    }
    return Math.max(0, end - 1);
}
