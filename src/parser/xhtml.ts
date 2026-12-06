import type { Instruction } from './types';

/**
 * Renders instructions to XHTML, following the markup DokuWiki's xhtml
 * renderer produces. Block elements carry `data-source-start` / `data-source-end`
 * attributes for scroll synchronisation.
 *
 * @param instructions The instructions produced by {@link parse}.
 * @returns The rendered HTML fragment.
 */
export function renderXhtml(instructions: Instruction[]): string {
    const out: string[] = [];
    for (const instruction of instructions) {
        switch (instruction.type) {
            case 'header':
                out.push(
                    `<h${instruction.level} ${sourceAttributes(instruction.start, instruction.end)}>` +
                        `${escapeHtml(instruction.text)}</h${instruction.level}>\n`,
                );
                break;
            case 'p_open':
                out.push(`<p ${sourceAttributes(instruction.start, instruction.end)}>\n`);
                break;
            case 'p_close':
                out.push('\n</p>\n');
                break;
            case 'cdata':
                out.push(escapeHtml(instruction.text));
                break;
        }
    }
    return out.join('');
}

/**
 * Builds the source-range attributes for a block element.
 *
 * @param start Offset of the first source character of the block.
 * @param end Offset after the last source character of the block.
 * @returns The attribute string, without surrounding spaces.
 */
function sourceAttributes(start: number, end: number): string {
    return `data-source-start="${start}" data-source-end="${end}"`;
}

/**
 * Escapes text for use in HTML element content and attribute values.
 *
 * @param text The raw text.
 * @returns The text with `&`, `<`, `>`, `"` and `'` replaced by entities.
 */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
