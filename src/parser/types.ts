/**
 * Shared types of the DokuWiki parser.
 *
 * The parser mirrors DokuWiki's own design: wiki text is turned into a flat list
 * of instructions, which a renderer then turns into output. Every instruction
 * records the source range it came from, so editor features (scroll sync,
 * outline, folding, links) can map rendered output back to the source.
 *
 * This module must stay free of `vscode` imports: it runs in Node, in browsers
 * and in unit tests.
 */

/** Half-open source range [start, end) in UTF-16 code units. */
export interface SourceRange {
    start: number;
    end: number;
}

/** A section heading. Level 1 is the largest (`====== … ======`). */
export interface HeaderInstruction extends SourceRange {
    type: 'header';
    level: number;
    text: string;
}

/** Opens a paragraph. */
export interface ParagraphOpenInstruction extends SourceRange {
    type: 'p_open';
}

/** Closes the paragraph opened before. */
export interface ParagraphCloseInstruction extends SourceRange {
    type: 'p_close';
}

/** Plain character data, rendered escaped. */
export interface CdataInstruction extends SourceRange {
    type: 'cdata';
    text: string;
}

/** All instruction types the parser can emit. */
export type Instruction =
    | HeaderInstruction
    | ParagraphOpenInstruction
    | ParagraphCloseInstruction
    | CdataInstruction;
