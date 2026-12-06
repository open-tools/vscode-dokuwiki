/**
 * Shared types of the DokuWiki parser.
 *
 * The parser mirrors DokuWiki's own design (`inc/Parsing`): a mode-based lexer
 * emits tokens, a handler turns them into a flat list of calls (instructions),
 * and a renderer turns the calls into output. Calls use DokuWiki's own call
 * names and argument order, so DokuWiki's documentation of the instruction
 * format applies.
 *
 * This folder must stay free of `vscode` imports: it runs in Node, in browsers
 * and in unit tests.
 */

/** Lexer token states, with the values of DokuWiki's `DOKU_LEXER_*` constants. */
export const LexerState = {
    Enter: 1,
    Matched: 2,
    Unmatched: 3,
    Exit: 4,
    Special: 5,
} as const;

/** One of the {@link LexerState} values. */
export type LexerStateValue = (typeof LexerState)[keyof typeof LexerState];

/**
 * One instruction: call name, call arguments and the source offset where it
 * starts. Offsets count UTF-16 code units in the source text after line-ending
 * normalisation (CRLF → LF).
 */
export type Call = [name: string, args: unknown[], pos: number];

/** Parsed media reference, as produced by DokuWiki's `Media::parseMedia()`. */
export interface MediaParams {
    type: 'internalmedia' | 'externalmedia';
    src: string;
    title: string | null;
    align: 'left' | 'right' | 'center' | null;
    width: string | null;
    height: string | null;
    cache: string;
    linking: 'details' | 'nolink' | 'direct' | 'linkonly';
}
