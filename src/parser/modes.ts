import type { WikiConfig } from './config';
import { Lists, Nest, Preformatted, Table, type Handler, type ModeHandler } from './handler';
import { escapeRegex, PARA_BREAK, type Lexer } from './lexer';
import { LexerState, type Call, type LexerStateValue, type MediaParams } from './types';

/**
 * Port of DokuWiki's parser modes (`inc/Parsing/ParserMode`) for the default
 * DokuWiki syntax flavour (`syntax` = `dw`). Every mode knows its sort order
 * (lower sorts win on ties), which modes it accepts inside, its patterns, and
 * how to turn its tokens into calls.
 */

/** Mode categories, as in DokuWiki's `ModeRegistry` (including its historical `substition` typo). */
export const Category = {
    Container: 'container',
    BaseOnly: 'baseonly',
    Formatting: 'formatting',
    Substitution: 'substition',
    Protected: 'protected',
    Disabled: 'disabled',
    Paragraphs: 'paragraphs',
} as const;

/** One of the {@link Category} values. */
export type CategoryName = (typeof Category)[keyof typeof Category];

/** The mode names of each category. */
export const DEFAULT_CATEGORIES: Readonly<Record<CategoryName, readonly string[]>> = {
    container: ['listblock', 'table', 'gfm_quote', 'gfm_hr'],
    baseonly: ['header'],
    formatting: ['strong', 'emphasis', 'underline', 'monospace', 'subscript', 'superscript', 'deleted', 'footnote'],
    substition: [
        'acronym', 'smiley', 'entity', 'internallink', 'media', 'externallink', 'linebreak', 'emaillink',
        'windowssharelink', 'notoc', 'nocache', 'multiplyentity', 'quotes', 'rss', 'macro',
        'plugintag',
    ],
    protected: ['preformatted', 'code', 'file'],
    disabled: ['unformatted'],
    paragraphs: ['eol'],
};

/** What modes need from the parser while connecting and handling. */
export interface ModeContext {
    /** The lexer patterns are registered with. */
    lexer: Lexer;
    /** The wiki configuration. */
    config: WikiConfig;
    /** Modes that consume their own line ends (no `eol` inside). */
    blockEolModes: Set<string>;
    /**
     * Parses text with a separate parser that lacks some modes.
     *
     * @param text The text to parse.
     * @param excludeCategories Categories whose modes are left out.
     * @param excludeModes Additional modes to leave out.
     * @returns The calls of the sub-parse, including paragraphs.
     */
    subParse(text: string, excludeCategories: CategoryName[], excludeModes: string[]): Call[];
}

/** Base class of all modes; port of DokuWiki's `AbstractMode`. */
export abstract class Mode implements ModeHandler {
    protected ctx!: ModeContext;
    private allowedModes = new Set<string>();

    /**
     * @param name The mode name.
     * @param sort The sort order; lower values take precedence.
     */
    public constructor(
        public readonly name: string,
        public readonly sort: number,
    ) {}

    /**
     * Gives the mode access to the parser and computes the accepted modes.
     *
     * @param ctx The parser context.
     * @param categories The modes of each category.
     */
    public setup(ctx: ModeContext, categories: Readonly<Record<CategoryName, readonly string[]>>): void {
        this.ctx = ctx;
        const modes = this.allowedCategories().flatMap((category) => categories[category]);
        this.allowedModes = new Set(this.filterAllowedModes(modes));
    }

    /** @returns The categories whose modes may occur inside this mode. */
    protected allowedCategories(): CategoryName[] {
        return [];
    }

    /**
     * Removes modes that must not occur inside this mode.
     *
     * @param modes The modes of the allowed categories.
     * @returns The modes actually allowed.
     */
    protected filterAllowedModes(modes: string[]): string[] {
        return modes;
    }

    /**
     * @param mode A mode name.
     * @returns Whether the given mode may occur inside this mode.
     */
    public accepts(mode: string): boolean {
        return this.allowedModes.has(mode);
    }

    /** Called for all modes before any patterns are registered. */
    public preConnect(): void {
        // optional
    }

    /**
     * Registers the patterns that start this mode inside another mode.
     *
     * @param _mode The mode this mode is connected to.
     */
    public connectTo(_mode: string): void {
        // optional
    }

    /** Registers the mode's own patterns, after all modes are connected. */
    public postConnect(): void {
        // optional
    }

    /** @inheritdoc */
    public abstract handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean;
}

/** The root mode; plain text becomes character data. */
class Base extends Mode {
    public constructor() {
        super('base', 0);
    }

    /** @inheritdoc */
    protected allowedCategories(): CategoryName[] {
        return Object.values(Category);
    }

    /** @inheritdoc */
    public handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean {
        if (state === LexerState.Unmatched) {
            handler.addCall('cdata', [match], pos);
            return true;
        }
        return false;
    }
}

/** Inline formatting such as `**bold**`; port of `AbstractFormatting`. */
class Formatting extends Mode {
    /**
     * @param name The mode name, also the instruction name prefix.
     * @param sort The sort order.
     * @param entry Pattern opening the formatting.
     * @param exit Pattern closing the formatting.
     */
    public constructor(
        name: string,
        sort: number,
        private readonly entry: string,
        private readonly exit: string,
    ) {
        super(name, sort);
    }

    /** @inheritdoc */
    protected allowedCategories(): CategoryName[] {
        return [Category.Formatting, Category.Substitution, Category.Disabled];
    }

    /** @inheritdoc */
    protected filterAllowedModes(modes: string[]): string[] {
        return modes.filter((mode) => mode !== this.name);
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        if (mode !== this.name) {
            this.ctx.lexer.addEntryPattern(this.entry, mode, this.name);
        }
    }

    /** @inheritdoc */
    public postConnect(): void {
        this.ctx.lexer.addExitPattern(this.exit, this.name);
        this.ctx.lexer.addCloserPattern(this.exit, this.name, PARA_BREAK);
    }

    /** @inheritdoc */
    public handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean {
        if (state === LexerState.Enter) {
            handler.addCall(`${this.name}_open`, [], pos);
        } else if (state === LexerState.Exit) {
            handler.addCall(`${this.name}_close`, [], pos);
        } else if (state === LexerState.Unmatched) {
            handler.addCall('cdata', [match], pos);
        }
        return true;
    }
}

/** Footnotes `((…))`, collected into a `nest` call. */
class Footnote extends Mode {
    public constructor() {
        super('footnote', 150);
    }

    /** @inheritdoc */
    protected allowedCategories(): CategoryName[] {
        return [Category.Container, Category.Formatting, Category.Substitution, Category.Protected, Category.Disabled];
    }

    /** @inheritdoc */
    protected filterAllowedModes(modes: string[]): string[] {
        return modes.filter((mode) => mode !== 'footnote');
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        this.ctx.lexer.addEntryPattern(String.raw`\(\(`, mode, 'footnote');
    }

    /** @inheritdoc */
    public postConnect(): void {
        this.ctx.lexer.addExitPattern(String.raw`\)\)`, 'footnote');
        this.ctx.lexer.addCloserPattern(String.raw`\)\)`, 'footnote');
    }

    /** @inheritdoc */
    public handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean {
        switch (state) {
            case LexerState.Enter:
                if (handler.status.footnote) {
                    handler.addCall('cdata', [match], pos);
                    break;
                }
                handler.status.footnote = true;
                handler.setCallWriter(new Nest(handler.getCallWriter(), 'footnote_close'));
                handler.addCall('footnote_open', [], pos);
                break;
            case LexerState.Exit: {
                if (!handler.status.footnote) {
                    handler.addCall('cdata', [match], pos);
                    break;
                }
                handler.status.footnote = false;
                handler.addCall('footnote_close', [], pos);
                const rewriter = handler.getCallWriter() as Nest;
                handler.setCallWriter(rewriter.process());
                break;
            }
            case LexerState.Unmatched:
                handler.addCall('cdata', [match], pos);
                break;
        }
        return true;
    }
}

/** A mode matched by one or more special patterns that emit a single call. */
class Special extends Mode {
    /**
     * @param name The mode name.
     * @param sort The sort order.
     * @param patterns The patterns of the mode.
     * @param toCall Turns a match into the call name and arguments, or `null` for no call.
     */
    public constructor(
        name: string,
        sort: number,
        private readonly patterns: () => string[],
        private readonly toCall: (match: string, handler: Handler) => [string, unknown[]] | null,
    ) {
        super(name, sort);
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        for (const pattern of this.patterns()) {
            this.ctx.lexer.addSpecialPattern(pattern, mode, this.name);
        }
    }

    /** @inheritdoc */
    public handle(match: string, _state: LexerStateValue, pos: number, handler: Handler): boolean {
        const call = this.toCall(match, handler);
        if (call) {
            handler.addCall(call[0], call[1], pos);
        }
        return true;
    }
}

/** Line ends; paragraphs are derived from them later. */
class Eol extends Mode {
    public constructor() {
        super('eol', 370);
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        if (!this.ctx.blockEolModes.has(mode)) {
            this.ctx.lexer.addSpecialPattern(String.raw`(?:^[ \t]*)?\n`, mode, 'eol');
        }
    }

    /** @inheritdoc */
    public handle(_match: string, _state: LexerStateValue, pos: number, handler: Handler): boolean {
        handler.addCall('eol', [], pos);
        return true;
    }
}

/** Text indented by two spaces or a tab. */
class PreformattedMode extends Mode {
    public constructor() {
        super('preformatted', 20);
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        const lexer = this.ctx.lexer;
        lexer.addEntryPattern(String.raw`\n  (?![\*\-])`, mode, 'preformatted');
        lexer.addEntryPattern(String.raw`\n\t(?![\*\-])`, mode, 'preformatted');
        lexer.addPattern(String.raw`\n  `, 'preformatted');
        lexer.addPattern(String.raw`\n\t`, 'preformatted');
    }

    /** @inheritdoc */
    public postConnect(): void {
        this.ctx.lexer.addExitPattern(String.raw`(?=\n[^ \t\n])`, 'preformatted');
        this.ctx.lexer.addExitPattern(String.raw`\n`, 'preformatted');
    }

    /** @inheritdoc */
    public handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean {
        switch (state) {
            case LexerState.Enter:
                handler.setCallWriter(new Preformatted(handler.getCallWriter()));
                handler.addCall('preformatted_start', [], pos);
                break;
            case LexerState.Exit: {
                handler.addCall('preformatted_end', [], pos);
                const rewriter = handler.getCallWriter() as Preformatted;
                handler.setCallWriter(rewriter.process());
                break;
            }
            case LexerState.Matched:
                handler.addCall('preformatted_newline', [], pos);
                break;
            case LexerState.Unmatched:
                handler.addCall('preformatted_content', [match], pos);
                break;
        }
        return true;
    }
}

/** Block quotes `> …`; the content is parsed by a sub-parser. */
class Quote extends Mode {
    public constructor() {
        super('gfm_quote', 220);
    }

    /** @inheritdoc */
    public preConnect(): void {
        this.ctx.blockEolModes.add('gfm_quote');
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        this.ctx.lexer.addSpecialPattern(String.raw`(?:^|\n)>[^\n]*(?:\n>[^\n]*)*`, mode, 'gfm_quote');
    }

    /** @inheritdoc */
    public handle(match: string, _state: LexerStateValue, pos: number, handler: Handler): boolean {
        const stripped = match.replace(/^\n+/, '');
        let cursor = match.length - stripped.length;
        const lines = stripped.split('\n').map((line) => {
            let depth = 0;
            let i = 0;
            while (i < line.length && line[i] === '>') {
                depth++;
                i++;
                if (line[i] === ' ') {
                    i++;
                }
            }
            const parsed = { depth, content: line.slice(i), offset: pos + cursor + i };
            cursor += line.length + 1;
            return parsed;
        });
        let currentDepth = 0;
        let buffer: string[] = [];
        let segmentStart = pos;
        for (const line of lines) {
            if (line.depth !== currentDepth) {
                if (buffer.length) {
                    this.emitBody(handler, segmentStart, buffer.join('\n'));
                    buffer = [];
                }
                for (; currentDepth < line.depth; currentDepth++) {
                    handler.addCall('quote_open', [], pos);
                }
                for (; currentDepth > line.depth; currentDepth--) {
                    handler.addCall('quote_close', [], pos);
                }
            }
            if (!buffer.length) {
                segmentStart = line.offset;
            }
            buffer.push(line.content);
        }
        if (buffer.length) {
            this.emitBody(handler, segmentStart, buffer.join('\n'));
        }
        for (; currentDepth > 0; currentDepth--) {
            handler.addCall('quote_close', [], pos + match.length);
        }
        return true;
    }

    /**
     * Parses the text of one quote level and adds it as a `nest` call,
     * with paragraphs flattened into line breaks.
     *
     * @param handler The handler collecting the calls.
     * @param segmentStart Source offset of the text.
     * @param body The quote text without the `>` markers.
     */
    private emitBody(handler: Handler, segmentStart: number, body: string): void {
        const stage: Call[] = this.ctx
            .subParse(body, [Category.BaseOnly], ['gfm_quote'])
            .map((call) => (call[0] === 'p_open' || call[0] === 'p_close' ? ['linebreak', [], call[2]] : call));
        while (stage.length && stage[0][0] === 'linebreak') {
            stage.shift();
        }
        while (stage.length && stage[stage.length - 1][0] === 'linebreak') {
            stage.pop();
        }
        const calls: Call[] = [];
        for (const call of stage) {
            if (call[0] === 'cdata' && (call[1][0] as string).includes('\n')) {
                (call[1][0] as string).split('\n').forEach((part, i) => {
                    if (i > 0) {
                        calls.push(['linebreak', [], call[2]]);
                    }
                    if (part !== '') {
                        calls.push(['cdata', [part], call[2]]);
                    }
                });
            } else {
                calls.push(call);
            }
        }
        if (!calls.length) {
            return;
        }
        const outer = handler.getCallWriter();
        const nest = new Nest(outer);
        handler.setCallWriter(nest);
        for (const call of calls) {
            handler.addCall(call[0], call[1], segmentStart + Math.max(0, call[2] - 1));
        }
        handler.setCallWriter(nest.process());
    }
}

/** Section headings `====== … ======`. */
class Header extends Mode {
    public constructor() {
        super('header', 50);
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        this.ctx.lexer.addSpecialPattern(String.raw`(?<=\n)[ \t]*={2,}[^\n]+={2,}[ \t]*(?=\n)`, mode, 'header');
    }

    /** @inheritdoc */
    public handle(match: string, _state: LexerStateValue, pos: number, handler: Handler): boolean {
        let title = match.trim();
        const level = Math.max(1, 7 - (/^=*/.exec(title) as RegExpExecArray)[0].length);
        title = title.replace(/^=+|=+$/g, '').trim();
        if (handler.status.section) {
            handler.addCall('section_close', [], pos);
        }
        handler.addCall('header', [title, level, pos], pos);
        handler.addCall('section_open', [level], pos);
        handler.status.section = true;
        return true;
    }
}

/** Tables with `^` header and `|` data cells. */
class TableMode extends Mode {
    public constructor() {
        super('table', 60);
    }

    /** @inheritdoc */
    protected allowedCategories(): CategoryName[] {
        return [Category.Formatting, Category.Substitution, Category.Disabled, Category.Protected];
    }

    /** @inheritdoc */
    public preConnect(): void {
        this.ctx.blockEolModes.add('table');
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        this.ctx.lexer.addEntryPattern(String.raw`[\t ]*\n\^`, mode, 'table');
        this.ctx.lexer.addEntryPattern(String.raw`[\t ]*\n\|`, mode, 'table');
    }

    /** @inheritdoc */
    public postConnect(): void {
        const lexer = this.ctx.lexer;
        lexer.addPattern(String.raw`\n\^`, 'table');
        lexer.addPattern(String.raw`\n\|`, 'table');
        lexer.addPattern(String.raw`[\t ]*:::[\t ]*(?=[\|\^])`, 'table');
        lexer.addPattern(String.raw`[\t ]+`, 'table');
        lexer.addPattern(String.raw`\^`, 'table');
        lexer.addPattern(String.raw`\|`, 'table');
        lexer.addExitPattern(String.raw`\n`, 'table');
    }

    /** @inheritdoc */
    public handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean {
        switch (state) {
            case LexerState.Enter:
                handler.setCallWriter(new Table(handler.getCallWriter()));
                handler.addCall('table_start', [pos + 1], pos);
                handler.addCall(match.trim() === '^' ? 'tableheader' : 'tablecell', [], pos);
                break;
            case LexerState.Exit: {
                handler.addCall('table_end', [pos], pos);
                const rewriter = handler.getCallWriter() as Table;
                handler.setCallWriter(rewriter.process());
                break;
            }
            case LexerState.Unmatched:
                if (match.trim() !== '') {
                    handler.addCall('cdata', [match], pos);
                }
                break;
            case LexerState.Matched:
                if (match === ' ') {
                    handler.addCall('cdata', [match], pos);
                } else if (match.includes(':::')) {
                    handler.addCall('rowspan', [match], pos);
                } else if (/\t+/.test(match) || / {2,}/.test(match)) {
                    handler.addCall('table_align', [match], pos);
                } else if (match === '\n|') {
                    handler.addCall('table_row', [], pos);
                    handler.addCall('tablecell', [], pos);
                } else if (match === '\n^') {
                    handler.addCall('table_row', [], pos);
                    handler.addCall('tableheader', [], pos);
                } else if (match === '|') {
                    handler.addCall('tablecell', [], pos);
                } else if (match === '^') {
                    handler.addCall('tableheader', [], pos);
                }
                break;
        }
        return true;
    }
}

/** Lists: items indented by two spaces and marked with `*` or `-`. */
class Listblock extends Mode {
    public constructor() {
        super('listblock', 10);
    }

    /** @inheritdoc */
    protected allowedCategories(): CategoryName[] {
        return [Category.Formatting, Category.Substitution, Category.Disabled, Category.Protected];
    }

    /** @inheritdoc */
    public preConnect(): void {
        this.ctx.blockEolModes.add('listblock');
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        const lexer = this.ctx.lexer;
        lexer.addEntryPattern(String.raw`[ \t]*\n {2,}[\-\*]`, mode, 'listblock');
        lexer.addEntryPattern(String.raw`[ \t]*\n\t{1,}[\-\*]`, mode, 'listblock');
        lexer.addPattern(String.raw`\n {2,}[\-\*]`, 'listblock');
        lexer.addPattern(String.raw`\n\t{1,}[\-\*]`, 'listblock');
    }

    /** @inheritdoc */
    public postConnect(): void {
        this.ctx.lexer.addExitPattern(String.raw`\n`, 'listblock');
    }

    /** @inheritdoc */
    public handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean {
        switch (state) {
            case LexerState.Enter:
                handler.setCallWriter(new Lists(handler.getCallWriter()));
                handler.addCall('list_open', [match], pos);
                break;
            case LexerState.Exit: {
                handler.addCall('list_close', [], pos);
                const rewriter = handler.getCallWriter() as Lists;
                handler.setCallWriter(rewriter.process());
                break;
            }
            case LexerState.Matched:
                handler.addCall('list_item', [match], pos);
                break;
            case LexerState.Unmatched:
                handler.addCall('cdata', [match], pos);
                break;
        }
        return true;
    }
}

/** A mode whose content is taken verbatim between an entry and an exit pattern. */
class Verbatim extends Mode {
    /**
     * @param name The mode name.
     * @param sort The sort order.
     * @param entries Entry patterns, each with the (alias) mode it enters.
     * @param exits Exit patterns of each (alias) mode.
     * @param toCall Turns the content into the call name and arguments.
     */
    public constructor(
        name: string,
        sort: number,
        private readonly entries: [pattern: string, mode: string][],
        private readonly exits: [pattern: string, mode: string][],
        private readonly toCall: (content: string) => [string, unknown[]],
    ) {
        super(name, sort);
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        for (const [pattern, target] of this.entries) {
            this.ctx.lexer.addEntryPattern(pattern, mode, target);
        }
    }

    /** @inheritdoc */
    public postConnect(): void {
        for (const [pattern, target] of this.exits) {
            this.ctx.lexer.addExitPattern(pattern, target);
            if (target !== this.name) {
                this.ctx.lexer.mapHandler(target, this.name);
            }
        }
    }

    /** @inheritdoc */
    public handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean {
        if (state === LexerState.Unmatched) {
            const [name, args] = this.toCall(match);
            handler.addCall(name, args, pos);
        }
        return true;
    }
}

/**
 * Splits `language filename [options]>content` of a code or file block,
 * like DokuWiki's `Code::parseAttributes()`.
 *
 * @param type The call name, `code` or `file`.
 * @param match The text after `<code` / `<file`.
 * @returns The call name and its arguments (text, language, filename, options).
 */
function codeCall(type: string, match: string): [string, unknown[]] {
    const gt = match.indexOf('>');
    let attr = gt >= 0 ? match.slice(0, gt) : match;
    const content = gt >= 0 ? match.slice(gt + 1) : '';
    let options: Record<string, unknown> | null = null;
    const optMatch = /\[.*\]/.exec(attr);
    if (optMatch) {
        attr = attr.replace(optMatch[0], '');
        options = parseHighlightOptions(optMatch[0]);
    }
    const parts = attr.trim().split(/\s+/).filter(Boolean);
    let language: string | null = parts[0] ?? null;
    const rest = attr.trim().slice(parts[0]?.length ?? 0).trim();
    const filename = rest !== '' ? rest : null;
    if (language === 'html') {
        language = 'html4strict';
    }
    if (language === '-') {
        language = null;
    }
    const args: unknown[] = [content, language, filename];
    if (options !== null) {
        args.push(options);
    }
    return [type, args];
}

/**
 * Parses `[enable_line_numbers=true …]` options of a code block, like
 * DokuWiki's `Code::parseHighlightOptions()`.
 *
 * @param options The bracketed option string.
 * @returns The recognised options, or `null` if there are none.
 */
function parseHighlightOptions(options: string): Record<string, unknown> | null {
    const result: Record<string, unknown> = {};
    const known = ['enable_line_numbers', 'start_line_numbers_at', 'highlight_lines_extra', 'enable_keyword_links'];
    for (const match of options.matchAll(/(\w+(?:="[^"]*"))|(\w+(?:=[^\s]*))|(\w+[^=\s\]])(?:\s*)/g)) {
        const text = match[0];
        const eq = text.indexOf('=');
        if (eq < 0) {
            result[text.trim()] = 1;
        } else {
            const value = text.slice(eq + 1).replace(/^"+|"+$/g, '');
            result[text.slice(0, eq)] = value !== '' ? value : 1;
        }
    }
    for (const key of Object.keys(result)) {
        if (!known.includes(key)) {
            delete result[key];
        }
    }
    if ('enable_line_numbers' in result) {
        result.enable_line_numbers = result.enable_line_numbers !== 'false' && Boolean(result.enable_line_numbers);
    }
    if ('highlight_lines_extra' in result) {
        result.highlight_lines_extra = [
            ...new Set(String(result.highlight_lines_extra).split(',').map((n) => parseInt(n, 10) || 0).filter(Boolean)),
        ];
    }
    if ('start_line_numbers_at' in result) {
        result.start_line_numbers_at = parseInt(String(result.start_line_numbers_at), 10) || 0;
    }
    if ('enable_keyword_links' in result) {
        result.enable_keyword_links = result.enable_keyword_links !== 'false' && Boolean(result.enable_keyword_links);
    }
    return Object.keys(result).length ? result : null;
}

/** Matches interwiki references such as `wp>Foo`. */
const INTERWIKI = /^[a-zA-Z0-9.]+>/;

/** Allowed characters of the local part of an e-mail address. */
const ATEXT = "0-9a-zA-Z!#$%&'*+/=?^_`{|}~-";

/** E-mail address pattern, like DokuWiki's `MailUtils::PREG_PATTERN_VALID_EMAIL`. */
export const EMAIL_PATTERN = `[${ATEXT}]+(?:\\.[${ATEXT}]+)*@(?:[0-9a-zA-Z][0-9a-zA-Z-]*\\.)+[a-zA-Z]{2,63}`;

/**
 * Checks whether a media source is an external URL, like `media_isexternal()`.
 *
 * @param src The media source.
 * @returns Whether it is an http(s) or ftp URL.
 */
export function isExternalMedia(src: string): boolean {
    return /^(?:https?|ftp):\/\//i.test(src);
}

/**
 * Parses a media reference `{{ src?params |title}}`, like DokuWiki's
 * `Media::parseMedia()`.
 *
 * @param match The complete reference including the braces.
 * @returns The parsed media parameters.
 */
export function parseMedia(match: string): MediaParams {
    const inner = match.replace(/^\{\{/, '').replace(/\}\}$/, '');
    const bar = inner.indexOf('|');
    const ref = bar >= 0 ? inner.slice(0, bar) : inner;
    const title = bar >= 0 ? inner.slice(bar + 1) : null;
    const ralign = ref.startsWith(' ');
    const lalign = ref.endsWith(' ');
    let align: MediaParams['align'] = lalign && ralign ? 'center' : ralign ? 'right' : lalign ? 'left' : null;
    const trimmed = ref.trim();
    const q = trimmed.lastIndexOf('?');
    const src = q >= 0 ? trimmed.slice(0, q) : trimmed;
    const param = q >= 0 ? trimmed.slice(q + 1) : '';
    let width: string | null = null;
    let height: string | null = null;
    const size = /(\d+)(x(\d+))?/i.exec(param);
    if (size) {
        width = size[1] && size[1] !== '0' ? size[1] : null;
        height = size[3] && size[3] !== '0' ? size[3] : null;
    }
    const linking: MediaParams['linking'] = /nolink/i.test(param)
        ? 'nolink'
        : /direct/i.test(param)
          ? 'direct'
          : /linkonly/i.test(param)
            ? 'linkonly'
            : 'details';
    const cache = /(nocache|recache)/i.exec(param)?.[1] ?? 'cache';
    const explicitAlign = /(left|right|center)/i.exec(param)?.[1];
    if (explicitAlign) {
        align = explicitAlign.toLowerCase() as MediaParams['align'];
    }
    const type = isExternalMedia(src) || INTERWIKI.test(src) ? 'externalmedia' : 'internalmedia';
    return { type, src, title, align, width, height, cache, linking };
}

/**
 * Classifies the target of a `[[…]]` link, like DokuWiki's `Link::classify()`.
 *
 * @param url The link target.
 * @param label The link title: text, parsed media, or `null`.
 * @returns The call name and its arguments.
 */
function classifyLink(url: string, label: string | MediaParams | null): [string, unknown[]] {
    if (INTERWIKI.test(url)) {
        const gt = url.indexOf('>');
        return ['interwikilink', [url, label, url.slice(0, gt).toLowerCase(), url.slice(gt + 1)]];
    }
    if (/^\\\\[^\\]+?\\/.test(url)) {
        return ['windowssharelink', [url, label]];
    }
    if (/^([a-z0-9\-.+]+?):\/\//i.test(url)) {
        return ['externallink', [url, label]];
    }
    if (new RegExp(`<${EMAIL_PATTERN}>`).test(url) || new RegExp(EMAIL_PATTERN).test(url)) {
        return ['emaillink', [url, label]];
    }
    if (/^#.+/.test(url)) {
        return ['locallink', [url.slice(1), label]];
    }
    return ['internallink', [url, label]];
}

/**
 * Makes a pattern for a scheme name that matches it case-insensitively.
 *
 * @param word The scheme name.
 * @returns A pattern matching the word in any letter case.
 */
function caseless(word: string): string {
    return word.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
}

/**
 * Builds the bare-URL patterns of the external link mode.
 *
 * @param schemes The recognised URL schemes.
 * @returns The patterns.
 */
function externalLinkPatterns(schemes: readonly string[]): string[] {
    const ltrs = String.raw`\w`;
    const gunk = String.raw`/#~:.?+=&%@!\-\[\]`;
    const punc = String.raw`.:?\-;,`;
    const host = ltrs + punc;
    const any = ltrs + gunk + punc;
    const tail = `(?=[${punc}]*[^${any}])`;
    const patterns = schemes.map((scheme) => `\\b${caseless(scheme)}://[${any}]+?${tail}`);
    patterns.push(String.raw`(?<![/\\])\b[wW][wW][wW]?\.` + `[${host}]+?\\.[${host}]+?[${any}]+?${tail}`);
    patterns.push(String.raw`(?<![/\\])\b[fF][tT][pP]?\.` + `[${host}]+?\\.[${host}]+?[${any}]+?${tail}`);
    return patterns;
}

/**
 * Handles typographic quotes; the call name is the special pattern's name.
 *
 * @param handler The handler, for the quote balance and the matched mode name.
 * @returns The quote call.
 */
function quoteCall(handler: Handler): [string, unknown[]] {
    let call = handler.getModeName();
    if (call === 'doublequoteclosing' && handler.status.doublequote <= 0) {
        call = 'doublequoteopening';
    }
    if (call === 'doublequoteopening') {
        handler.status.doublequote++;
    } else if (call === 'doublequoteclosing') {
        handler.status.doublequote = Math.max(0, handler.status.doublequote - 1);
    }
    return [call, []];
}

/** Typographic quotes, one special pattern per quote kind. */
class Quotes extends Mode {
    public constructor() {
        super('quotes', 280);
    }

    /** @inheritdoc */
    public connectTo(mode: string): void {
        const ws = String.raw`\s/#~:+=&%@\-()\]\[{}><"'*_`;
        const punc = String.raw`;,.?!`;
        const lexer = this.ctx.lexer;
        if (this.ctx.config.typography === 2) {
            lexer.addSpecialPattern(`(?<=^|[${ws}])'(?=[^${ws}${punc}])`, mode, 'singlequoteopening');
            lexer.addSpecialPattern(`(?<=^|[^${ws}]|[${punc}])'(?=$|[${ws}${punc}])`, mode, 'singlequoteclosing');
            lexer.addSpecialPattern(`(?<=^|[^${ws}${punc}])'(?=$|[^${ws}${punc}])`, mode, 'apostrophe');
        }
        lexer.addSpecialPattern(`(?<=^|[${ws}])"(?=[^${ws}${punc}])`, mode, 'doublequoteopening');
        lexer.addSpecialPattern('"', mode, 'doublequoteclosing');
    }

    /** @inheritdoc */
    public postConnect(): void {
        for (const name of ['singlequoteopening', 'singlequoteclosing', 'apostrophe', 'doublequoteopening', 'doublequoteclosing']) {
            this.ctx.lexer.mapHandler(name, 'quotes');
        }
    }

    /** @inheritdoc */
    public handle(_match: string, _state: LexerStateValue, pos: number, handler: Handler): boolean {
        const [name, args] = quoteCall(handler);
        handler.addCall(name, args, pos);
        return true;
    }
}

/**
 * Parses the options of an RSS reference, like DokuWiki's `Rss::handle()`.
 *
 * @param match The complete `{{rss>…}}` reference.
 * @returns The `rss` call arguments: URL and parameters.
 */
function rssCall(match: string): [string, unknown[]] {
    const inner = match.replace(/^\{\{rss>/, '').replace(/\}\}$/, '');
    const space = inner.indexOf(' ');
    const url = space >= 0 ? inner.slice(0, space) : inner;
    const params = space >= 0 ? inner.slice(space + 1) : '';
    return [
        'rss',
        [
            url,
            {
                max: /\b(\d+)\b/.exec(params)?.[1] ?? 8,
                reverse: /rev/.test(params),
                author: /\b(by|author)/.test(params),
                date: /\b(date)/.test(params),
                details: /\b(desc|detail)/.test(params),
                nosort: /\b(nosort)\b/.test(params),
            },
        ],
    ];
}

/**
 * Tag names that are never treated as plugin syntax: the core syntax tags and
 * HTML elements, which DokuWiki shows as plain text.
 */
const NON_PLUGIN_TAGS = [
    'sub', 'sup', 'del', 'code', 'file', 'nowiki', 'a', 'abbr', 'b', 'big', 'blockquote', 'br', 'center',
    'cite', 'dd', 'div', 'dl', 'dt', 'em', 'font', 'h[1-6]', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark',
    'ol', 'p', 'pre', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'table', 'td', 'th', 'tr',
    'tt', 'u', 'ul', 'var',
];

/**
 * Builds the patterns of the preview-only `plugintag` mode. It marks the tags
 * of syntax plugins such as `<WRAP box>…</WRAP>` or `<note>…</note>`: an
 * opening tag that has a matching closing tag later on, a self-closing tag,
 * and a closing tag. The content between the tags is parsed normally.
 *
 * @returns The patterns.
 */
function pluginTagPatterns(): string[] {
    const caseless = (tag: string): string => tag.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
    const name = String.raw`(?!(?:${NON_PLUGIN_TAGS.map(caseless).join('|')})[\s/>])[a-zA-Z][\w-]*`;
    return [
        String.raw`<(?<dwplugintag>${name})(?:\s[^>\n]*)?(?<!/)>(?=.*?</\k<dwplugintag>>)`,
        String.raw`<${name}(?:\s[^>\n]*)?/>`,
        `</${name}>`,
    ];
}

/**
 * Creates all modes of the DokuWiki syntax flavour.
 *
 * @param config The wiki configuration (smileys, entities, acronyms, schemes, typography).
 * @returns The mode objects, including the base mode, unsorted.
 */
export function createModes(config: WikiConfig): Mode[] {
    const modes: Mode[] = [
        new Base(),
        new Formatting('strong', 70, String.raw`\*\*(?=[^\s*])`, String.raw`(?<=[^\s])\*\*`),
        new Formatting('emphasis', 80, '//(?=[^\\s/])', '(?<=[^\\s])//'),
        new Formatting('underline', 90, '__(?=[^\\s_])', '(?<=[^\\s])__'),
        new Formatting('monospace', 100, "''(?=[^\\s'])", "(?<=[^\\s])''"),
        new Formatting('subscript', 110, '<sub>(?=[^\\s])', '(?<=[^\\s])</sub>'),
        new Formatting('superscript', 120, '<sup>(?=[^\\s])', '(?<=[^\\s])</sup>'),
        new Formatting('deleted', 130, '<del>(?=[^\\s])', '(?<=[^\\s])</del>'),
        new Footnote(),
        new Eol(),
        new PreformattedMode(),
        new Quote(),
        new Special('gfm_hr', 160, () => [String.raw`\n-{4,}(?=\n)`], () => ['hr', []]),
        new Special('externallink', 330, () => externalLinkPatterns(config.schemes), (match) => {
            let url = match;
            let title: string | null = null;
            if (url.startsWith('ftp') && !url.startsWith('ftp://')) {
                title = url;
                url = `ftp://${url}`;
            }
            if (url.startsWith('www')) {
                title = url;
                url = `http://${url}`;
            }
            return ['externallink', [url, title]];
        }),
        new Special('emaillink', 340, () => [`<${EMAIL_PATTERN}>`], (match) => [
            'emaillink',
            [match.replace(/^<|>$/g, ''), null],
        ]),
        new Special('windowssharelink', 350, () => [String.raw`\\\\\w+?(?:\\[\w\-$]+)+`], (match) => [
            'windowssharelink',
            [match, null],
        ]),
        new Special('notoc', 30, () => ['~~NOTOC~~'], () => ['notoc', []]),
        new Special('nocache', 40, () => ['~~NOCACHE~~'], () => ['nocache', []]),
        new Special('macro', 45, () => [String.raw`~~[A-Z][A-Z0-9_]*(?::[^~\n]*)?~~`], (match) => ['macro', [match]]),
        new Special('plugintag', 315, pluginTagPatterns, (match) => ['plugintag', [match]]),
        new Special('rss', 310, () => [String.raw`\{\{rss>[^\}]+\}\}`], rssCall),
        new Special('multiplyentity', 270, () => [String.raw`(?<=\b)(?:[1-9]|\d{2,})[xX]\d+(?=\b)`], (match) => {
            const numbers = match.match(/\d+/g) as RegExpMatchArray;
            return ['multiplyentity', [numbers[0], numbers[1]]];
        }),
        new Verbatim('code', 200, [[String.raw`<code\b(?=.*</code>)`, 'code']], [['</code>', 'code']], (m) =>
            codeCall('code', m),
        ),
        new Verbatim('file', 210, [[String.raw`<file\b(?=.*</file>)`, 'file']], [['</file>', 'file']], (m) =>
            codeCall('file', m),
        ),
        new Verbatim(
            'unformatted',
            170,
            [
                ['<nowiki>(?=.*</nowiki>)', 'unformatted'],
                ['%%(?=.*%%)', 'unformattedalt'],
            ],
            [
                ['</nowiki>', 'unformatted'],
                ['%%', 'unformattedalt'],
            ],
            (content) => ['unformatted', [content]],
        ),
        new Header(),
        new Special('linebreak', 140, () => [String.raw`\\{2}(?:[ \t]|(?=\n))`], () => ['linebreak', []]),
        new Special('internallink', 300, () => [String.raw`\[\[.*?\]\](?!\])`], (match) => {
            const inner = match.replace(/^\[\[/, '').replace(/\]\]$/, '');
            const bar = inner.indexOf('|');
            const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
            let label: string | MediaParams | null = bar >= 0 ? inner.slice(bar + 1) : null;
            if (typeof label === 'string' && /^\{\{[^}]+\}\}$/.test(label)) {
                label = parseMedia(label);
            }
            return classifyLink(target, label);
        }),
        new Special('media', 320, () => [String.raw`\{\{(?:[^\}]|(?:\}[^\}]))+\}\}`], (match) => {
            const p = parseMedia(match);
            return [p.type, [p.src, p.title, p.align, p.width, p.height, p.cache, p.linking]];
        }),
        new TableMode(),
        new Listblock(),
    ];
    if (config.typography) {
        modes.push(new Quotes());
    }
    const smileys = Object.keys(config.smileys);
    if (smileys.length) {
        const pattern = smileys.map((s) => `(?<=\\W|^)${escapeRegex(s)}(?=\\W|$)`).join('|');
        modes.push(new Special('smiley', 230, () => [pattern], (match) => ['smiley', [match]]));
    }
    const acronyms = Object.keys(config.acronyms).sort((a, b) => b.length - a.length);
    if (acronyms.length) {
        const bound = String.raw`[\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]`;
        const pattern = `(?<=^|${bound})(?:${acronyms.map(escapeRegex).join('|')})(?=${bound})`;
        modes.push(new Special('acronym', 240, () => [pattern], (match) => ['acronym', [match]]));
    }
    const entities = Object.keys(config.entities);
    if (entities.length) {
        const pattern = entities.map(escapeRegex).join('|');
        modes.push(new Special('entity', 260, () => [pattern], (match) => ['entity', [match]]));
    }
    return modes;
}
