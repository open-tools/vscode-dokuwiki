import type { Instruction } from './types';

/**
 * Matches a DokuWiki heading line, e.g. `===== Title =====`.
 * Capture 1 holds the leading `=` run, capture 2 the raw title.
 */
const HEADER_LINE = /^[ \t]*(={2,})(.+?)={2,}[ \t]*$/;

/**
 * Parses DokuWiki text into a list of instructions.
 *
 * Scaffold implementation: it knows headings and paragraphs only. It will be
 * replaced by a mode-based lexer that follows DokuWiki's `inc/Parsing/` design.
 *
 * @param text The complete wiki page source.
 * @returns The instructions in document order, each with its source range.
 */
export function parse(text: string): Instruction[] {
    const instructions: Instruction[] = [];
    const source = text.replace(/\r\n?/g, '\n');
    let paragraph: { start: number; end: number; lines: string[] } | null = null;

    /**
     * Emits the pending paragraph, if any, and resets it.
     */
    const flushParagraph = (): void => {
        if (!paragraph) {
            return;
        }
        instructions.push({ type: 'p_open', start: paragraph.start, end: paragraph.start });
        instructions.push({
            type: 'cdata',
            text: paragraph.lines.join('\n'),
            start: paragraph.start,
            end: paragraph.end,
        });
        instructions.push({ type: 'p_close', start: paragraph.end, end: paragraph.end });
        paragraph = null;
    };

    let offset = 0;
    for (const line of source.split('\n')) {
        const start = offset;
        const end = start + line.length;
        offset = end + 1;

        const header = HEADER_LINE.exec(line);
        if (header) {
            flushParagraph();
            instructions.push({
                type: 'header',
                level: headerLevel(header[1].length),
                text: header[2].trim(),
                start,
                end,
            });
            continue;
        }

        if (line.trim() === '') {
            flushParagraph();
            continue;
        }

        if (paragraph) {
            paragraph.lines.push(line);
            paragraph.end = end;
        } else {
            paragraph = { start, end, lines: [line] };
        }
    }
    flushParagraph();

    return instructions;
}

/**
 * Converts the number of leading `=` characters into a heading level, as
 * DokuWiki does: six `=` give level 1, two `=` give level 5.
 *
 * @param equalSigns Length of the leading `=` run of the heading line.
 * @returns The heading level, between 1 and 5.
 */
export function headerLevel(equalSigns: number): number {
    return Math.min(5, Math.max(1, 7 - equalSigns));
}
