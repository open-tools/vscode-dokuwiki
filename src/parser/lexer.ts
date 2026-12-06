import { LexerState, type LexerStateValue } from './types';

/**
 * Port of DokuWiki's mode-based lexer (`inc/Parsing/Lexer`).
 *
 * Every mode owns a set of patterns that are combined into one alternation.
 * At each step the earliest match wins; among matches at the same position the
 * pattern registered first wins. A pattern either enters another mode, exits
 * the current one, is "special" (enter and exit in one step), or is a plain
 * match inside the current mode. Text between matches is reported as
 * "unmatched".
 *
 * Patterns are JavaScript regular expression sources, compiled with the `m`
 * and `s` flags as in DokuWiki. They must not use backreferences.
 */

/** Label of an exit pattern. */
const MODE_EXIT = '__exit';
/** Prefix of the label of a special pattern. */
const MODE_SPECIAL_PREFIX = '_';

/** A paragraph break: an empty or whitespace-only line. */
export const PARA_BREAK = String.raw`\n[ \t]*\n`;

/** Pattern label: `true` for a plain match, otherwise a mode name, the exit marker or a special name. */
type Label = true | string;

/** Receives the tokens produced by the lexer. */
export interface TokenHandler {
    /**
     * Handles one token.
     *
     * @param modeName Name of the handling mode (after handler mapping).
     * @param match The matched or unmatched text.
     * @param state The token state, one of the {@link LexerState} values.
     * @param pos Offset of the token in the lexed text.
     * @param originalModeName Mode name before handler mapping.
     * @returns `false` to abort lexing.
     */
    handleToken(modeName: string, match: string, state: LexerStateValue, pos: number, originalModeName: string): boolean;
}

/** Result of one search in a {@link ParallelRegex}. */
interface SplitResult {
    /** Offset of the match in the subject. */
    index: number;
    /** The matched text. */
    match: string;
    /** Label of the pattern that matched. */
    label: Label;
}

/** A set of patterns searched as one alternation, port of DokuWiki's `ParallelRegex`. */
class ParallelRegex {
    private readonly patterns: { pattern: string; label: Label }[] = [];
    private regex: RegExp | null = null;
    private groupIndexes: number[] = [];

    /**
     * Adds a pattern to the set.
     *
     * @param pattern Regular expression source.
     * @param label What the lexer does when this pattern matches.
     */
    public addPattern(pattern: string, label: Label = true): void {
        this.patterns.push({ pattern, label });
        this.regex = null;
    }

    /** @returns The registered patterns with their labels. */
    public getPatterns(): readonly { pattern: string; label: Label }[] {
        return this.patterns;
    }

    /**
     * Finds the earliest match of any pattern at or after the given offset.
     *
     * @param subject The text to search.
     * @param offset Where to start searching.
     * @returns The match, or `null` if no pattern matches.
     */
    public split(subject: string, offset: number): SplitResult | null {
        if (this.patterns.length === 0) {
            return null;
        }
        const regex = this.compile();
        regex.lastIndex = offset;
        const match = regex.exec(subject);
        if (!match) {
            return null;
        }
        const position = this.groupIndexes.findIndex((group) => match[group] !== undefined);
        return { index: match.index, match: match[0], label: this.patterns[position].label };
    }

    /**
     * Builds the combined regular expression, wrapping every pattern in a
     * capturing group so the matching pattern can be identified.
     *
     * @returns The compiled expression.
     */
    private compile(): RegExp {
        if (this.regex) {
            return this.regex;
        }
        this.groupIndexes = [];
        let group = 1;
        for (const { pattern } of this.patterns) {
            this.groupIndexes.push(group);
            group += 1 + countGroups(pattern);
        }
        this.regex = new RegExp(this.patterns.map(({ pattern }) => `(${pattern})`).join('|'), 'gms');
        return this.regex;
    }
}

/**
 * Counts the capturing groups of a regular expression source.
 *
 * @param pattern Regular expression source.
 * @returns The number of capturing groups.
 */
function countGroups(pattern: string): number {
    return (new RegExp(`${pattern}|`).exec('') as RegExpExecArray).length - 1;
}

/**
 * Checks ahead of a mode entry whether the closing delimiter exists before a
 * boundary, skipping "opaque" spans (port of DokuWiki's `CloserPattern`).
 */
class CloserPattern {
    private scan: RegExp | null = null;
    private successFrom: number | null = null;
    private closerPos: number | null = null;
    private failFrom: number | null = null;
    private failUntil: number | null = null;

    /**
     * @param closer Pattern of the closing delimiter.
     * @param boundary Pattern that must not occur before the closer, if any.
     */
    public constructor(
        private readonly closer: string,
        private readonly boundary: string | null,
    ) {}

    /** @returns Whether {@link compile} has been called. */
    public isCompiled(): boolean {
        return this.scan !== null;
    }

    /**
     * Builds the scanning expression.
     *
     * @param opaqueSpans Patterns of spans in which a closer does not count.
     */
    public compile(opaqueSpans: string[]): void {
        const alternatives: string[] = [];
        if (this.boundary !== null) {
            alternatives.push(`(?<bound>${this.boundary})`);
        }
        alternatives.push(`(?<closer>${this.closer})`, ...opaqueSpans);
        this.scan = new RegExp(alternatives.join('|'), 'gms');
    }

    /**
     * Finds the position of the closer, starting at the given offset.
     *
     * @param subject The lexed text.
     * @param from Offset right after the entry match.
     * @returns The offset of the closer, or `null` if there is none before a boundary.
     */
    public position(subject: string, from: number): number | null {
        if (this.successFrom !== null && this.closerPos !== null && from >= this.successFrom && from <= this.closerPos) {
            return this.closerPos;
        }
        if (this.failFrom !== null && this.failUntil !== null && from >= this.failFrom && from < this.failUntil) {
            return null;
        }
        const scan = this.scan as RegExp;
        let pos = from;
        while (pos <= subject.length) {
            scan.lastIndex = pos;
            const match = scan.exec(subject);
            if (!match) {
                break;
            }
            if (match.groups?.bound !== undefined) {
                this.failFrom = from;
                this.failUntil = match.index + 1;
                return null;
            }
            if (match.groups?.closer !== undefined) {
                this.successFrom = from;
                this.closerPos = match.index;
                return this.closerPos;
            }
            pos = Math.max(match.index + match[0].length, pos + 1);
        }
        this.failFrom = from;
        this.failUntil = subject.length + 1;
        return null;
    }

    /** Clears the memoised results; called at the start of each parse. */
    public reset(): void {
        this.successFrom = null;
        this.closerPos = null;
        this.failFrom = null;
        this.failUntil = null;
    }
}

/** Port of DokuWiki's `Lexer`. */
export class Lexer {
    private readonly regexes = new Map<string, ParallelRegex>();
    private readonly modeHandlers = new Map<string, string>();
    private readonly closerPatterns = new Map<string, CloserPattern>();
    private stack: string[];

    /**
     * @param handler Receives the tokens.
     * @param start Name of the initial mode.
     */
    public constructor(
        private readonly handler: TokenHandler,
        private readonly start: string,
    ) {
        this.stack = [start];
    }

    /**
     * Adds a pattern that produces a plain match inside a mode.
     *
     * @param pattern Regular expression source.
     * @param mode The mode the pattern is active in.
     */
    public addPattern(pattern: string, mode: string): void {
        this.regexFor(mode).addPattern(pattern);
    }

    /**
     * Adds a pattern that enters a new mode.
     *
     * @param pattern Regular expression source.
     * @param mode The mode the pattern is active in.
     * @param newMode The mode to enter.
     */
    public addEntryPattern(pattern: string, mode: string, newMode: string): void {
        this.regexFor(mode).addPattern(pattern, newMode);
    }

    /**
     * Adds a pattern that leaves the given mode.
     *
     * @param pattern Regular expression source.
     * @param mode The mode to leave.
     */
    public addExitPattern(pattern: string, mode: string): void {
        this.regexFor(mode).addPattern(pattern, MODE_EXIT);
    }

    /**
     * Adds a pattern that enters and immediately leaves a mode.
     *
     * @param pattern Regular expression source.
     * @param mode The mode the pattern is active in.
     * @param special The mode to report the token for.
     */
    public addSpecialPattern(pattern: string, mode: string, special: string): void {
        this.regexFor(mode).addPattern(pattern, MODE_SPECIAL_PREFIX + special);
    }

    /**
     * Requires that a mode is only entered when its closer exists ahead.
     *
     * @param pattern Pattern of the closing delimiter.
     * @param mode The guarded mode.
     * @param boundary Pattern that must not occur before the closer, if any.
     */
    public addCloserPattern(pattern: string, mode: string, boundary: string | null = null): void {
        this.closerPatterns.set(mode, new CloserPattern(pattern, boundary));
    }

    /**
     * Routes the tokens of one mode to the handler of another.
     *
     * @param mode The mode whose tokens are rerouted.
     * @param handler The handler mode name to report instead.
     */
    public mapHandler(mode: string, handler: string): void {
        this.modeHandlers.set(mode, handler);
    }

    /**
     * Lexes the text and reports all tokens to the handler.
     *
     * @param raw The text to lex.
     * @returns `false` if lexing was aborted.
     */
    public parse(raw: string): boolean {
        this.stack = [this.start];
        for (const closer of this.closerPatterns.values()) {
            closer.reset();
        }
        let offset = 0;
        for (;;) {
            const parsed = this.reduce(raw, offset);
            if (parsed === false) {
                return false;
            }
            if (parsed === true) {
                break;
            }
            const { unmatched, matched, label } = parsed;
            const matchPos = offset + unmatched.length;
            if (!this.dispatchTokens(unmatched, matched, label, offset, matchPos)) {
                return false;
            }
            const newOffset = matchPos + matched.length;
            if (newOffset === offset && label !== MODE_EXIT) {
                return false;
            }
            offset = newOffset;
        }
        return this.invokeHandler(raw.slice(offset), LexerState.Unmatched, offset);
    }

    /**
     * Reports the unmatched text before a match and the match itself, and
     * updates the mode stack.
     *
     * @param unmatched Text before the match.
     * @param matched The matched text.
     * @param label Label of the matching pattern.
     * @param initialPos Offset of the unmatched text.
     * @param matchPos Offset of the match.
     * @returns `false` to abort lexing.
     */
    private dispatchTokens(unmatched: string, matched: string, label: Label, initialPos: number, matchPos: number): boolean {
        if (!this.invokeHandler(unmatched, LexerState.Unmatched, initialPos)) {
            return false;
        }
        if (label === MODE_EXIT) {
            if (!this.invokeHandler(matched, LexerState.Exit, matchPos)) {
                return false;
            }
            return this.leave();
        }
        if (label !== true && label.startsWith(MODE_SPECIAL_PREFIX)) {
            this.stack.push(label.slice(MODE_SPECIAL_PREFIX.length));
            if (!this.invokeHandler(matched, LexerState.Special, matchPos)) {
                return false;
            }
            return this.leave();
        }
        if (label !== true) {
            this.stack.push(label);
            return this.invokeHandler(matched, LexerState.Enter, matchPos);
        }
        return this.invokeHandler(matched, LexerState.Matched, matchPos);
    }

    /**
     * Leaves the current mode.
     *
     * @returns `false` if the stack only holds the start mode.
     */
    private leave(): boolean {
        if (this.stack.length === 1) {
            return false;
        }
        this.stack.pop();
        return true;
    }

    /** @returns The current mode. */
    private current(): string {
        return this.stack[this.stack.length - 1];
    }

    /**
     * Passes one token to the handler. Empty tokens are skipped, except exits.
     *
     * @param content The token text.
     * @param state The token state.
     * @param pos Offset of the token.
     * @returns `false` to abort lexing.
     */
    private invokeHandler(content: string, state: LexerStateValue, pos: number): boolean {
        if (content === '' && state !== LexerState.Exit) {
            return true;
        }
        const originalName = this.current();
        const modeName = this.modeHandlers.get(originalName) ?? originalName;
        return this.handler.handleToken(modeName, content, state, pos, originalName);
    }

    /**
     * Finds the next usable match in the current mode, skipping entries whose
     * closer is missing.
     *
     * @param raw The lexed text.
     * @param offset Where to start searching.
     * @returns `false` if the mode has no patterns, `true` at the end of the
     *     input, otherwise the unmatched text, the match and its label.
     */
    private reduce(raw: string, offset: number): boolean | { unmatched: string; matched: string; label: Label } {
        const regex = this.regexes.get(this.current());
        if (!regex) {
            return false;
        }
        if (offset >= raw.length) {
            return true;
        }
        const initialOffset = offset;
        for (;;) {
            const split = regex.split(raw, offset);
            if (!split) {
                return true;
            }
            const { index, match, label } = split;
            if (
                typeof label === 'string' &&
                this.closerPatterns.has(label) &&
                !this.canEnter(label, raw, index + match.length)
            ) {
                offset = index + 1;
                if (offset >= raw.length) {
                    return true;
                }
                continue;
            }
            return { unmatched: raw.slice(initialOffset, index), matched: match, label };
        }
    }

    /**
     * Checks whether a guarded mode may be entered: its closer must exist and
     * must come before the closer of the nearest guarded enclosing mode.
     *
     * @param mode The mode to enter.
     * @param subject The lexed text.
     * @param from Offset right after the entry match.
     * @returns Whether the mode may be entered.
     */
    private canEnter(mode: string, subject: string, from: number): boolean {
        const closerPos = this.closerPosition(mode, subject, from);
        if (closerPos === null) {
            return false;
        }
        const enclosing = this.nearestGuardedAncestor(mode);
        if (enclosing !== null) {
            const enclosingPos = this.closerPosition(enclosing, subject, from);
            if (enclosingPos !== null && enclosingPos < closerPos) {
                return false;
            }
        }
        return true;
    }

    /**
     * Finds the innermost mode on the stack that has a closer pattern.
     *
     * @param mode The mode about to be entered.
     * @returns The enclosing guarded mode, or `null`.
     */
    private nearestGuardedAncestor(mode: string): string | null {
        for (let i = this.stack.length - 1; i >= 0; i--) {
            const enclosing = this.stack[i];
            if (enclosing === mode) {
                return null;
            }
            if (this.closerPatterns.has(enclosing)) {
                return enclosing;
            }
        }
        return null;
    }

    /**
     * Finds the closer position of a guarded mode, compiling its scanner on first use.
     *
     * @param mode The guarded mode.
     * @param subject The lexed text.
     * @param from Where to start searching.
     * @returns The closer offset, or `null`.
     */
    private closerPosition(mode: string, subject: string, from: number): number | null {
        const closer = this.closerPatterns.get(mode) as CloserPattern;
        if (!closer.isCompiled()) {
            closer.compile(this.opaqueSpans(mode));
        }
        return closer.position(subject, from);
    }

    /**
     * Builds the patterns of spans inside which a closer of the mode does not
     * count: specials and plain matches of the mode, and verbatim sub-modes
     * (e.g. `%%…%%`) including their content.
     *
     * @param mode The guarded mode.
     * @returns Regular expression sources of the opaque spans.
     */
    private opaqueSpans(mode: string): string[] {
        const regex = this.regexes.get(mode);
        if (!regex) {
            return [];
        }
        const spans: string[] = [];
        for (const { pattern, label } of regex.getPatterns()) {
            if (label === MODE_EXIT) {
                continue;
            }
            if (label === true || label.startsWith(MODE_SPECIAL_PREFIX)) {
                spans.push(`(?:${pattern})`);
                continue;
            }
            const exit = this.verbatimExit(label);
            if (exit !== null) {
                spans.push(`(?:${pattern}.*?${exit})`);
            }
        }
        return spans;
    }

    /**
     * Returns the exit pattern of a mode that has nothing but exit patterns.
     *
     * @param mode The mode to inspect.
     * @returns The combined exit pattern, or `null` if the mode is not verbatim.
     */
    private verbatimExit(mode: string): string | null {
        const regex = this.regexes.get(mode);
        if (!regex) {
            return null;
        }
        const exits: string[] = [];
        for (const { pattern, label } of regex.getPatterns()) {
            if (label !== MODE_EXIT) {
                return null;
            }
            exits.push(pattern);
        }
        return exits.length ? `(?:${exits.join('|')})` : null;
    }

    /**
     * Returns the pattern set of a mode, creating it if needed.
     *
     * @param mode The mode name.
     * @returns The pattern set.
     */
    private regexFor(mode: string): ParallelRegex {
        let regex = this.regexes.get(mode);
        if (!regex) {
            regex = new ParallelRegex();
            this.regexes.set(mode, regex);
        }
        return regex;
    }
}

/**
 * Escapes a literal string for use in a pattern.
 *
 * @param text The literal text.
 * @returns The escaped regular expression source.
 */
export function escapeRegex(text: string): string {
    return text.replace(/[\\^$.*+?()[\]{}|/\-=!<>:]/g, '\\$&');
}
