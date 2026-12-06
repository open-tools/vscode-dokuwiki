import { createConfig, type WikiConfig } from './config';
import { Handler } from './handler';
import { Lexer } from './lexer';
import { createModes, DEFAULT_CATEGORIES, type CategoryName, type Mode, type ModeContext } from './modes';
import type { Call } from './types';

/**
 * Port of DokuWiki's `Parser`: connects the modes, lexes the text and lets
 * the handler build the call list.
 */
export class Parser {
    private readonly handler = new Handler();
    private readonly lexer = new Lexer(this.handler, 'base');
    private readonly subParsers = new Map<string, Parser>();

    /**
     * Creates a parser and registers the patterns of all modes.
     *
     * @param config The wiki configuration.
     * @param excludedModes Modes to leave out (used for sub-parsers).
     */
    public constructor(
        private readonly config: WikiConfig = createConfig(),
        excludedModes: ReadonlySet<string> = new Set(),
    ) {
        const ctx: ModeContext = {
            lexer: this.lexer,
            config,
            blockEolModes: new Set(),
            subParse: (text, categories, modes) => this.subParser(categories, modes).parse(text),
        };
        const all = createModes(config).filter((mode) => !excludedModes.has(mode.name));
        const base = all.find((mode) => mode.name === 'base') as Mode;
        const modes = all.filter((mode) => mode !== base).sort((a, b) => a.sort - b.sort);
        const ordered = [base, ...modes];
        for (const mode of ordered) {
            mode.setup(ctx, DEFAULT_CATEGORIES);
            this.handler.registerMode(mode.name, mode);
        }
        for (const mode of modes) {
            mode.preConnect();
        }
        for (const mode of modes) {
            for (const target of ordered) {
                if (target.accepts(mode.name)) {
                    mode.connectTo(target.name);
                }
            }
            mode.postConnect();
        }
    }

    /**
     * Parses wiki text into calls.
     *
     * @param text The wiki text.
     * @returns The calls. Positions are offsets in the text with a newline
     *     prepended (DokuWiki's padding); {@link parse} corrects them.
     */
    public parse(text: string): Call[] {
        this.handler.reset();
        this.lexer.parse(`\n${text.replace(/\r\n?/g, '\n')}\n`);
        return this.handler.finalize();
    }

    /**
     * Returns a cached parser without the given categories and modes.
     *
     * @param categories Categories whose modes are excluded.
     * @param modes Additional modes to exclude.
     * @returns The sub-parser.
     */
    private subParser(categories: CategoryName[], modes: string[]): Parser {
        const key = `${categories.join(',')}|${modes.join(',')}`;
        let parser = this.subParsers.get(key);
        if (!parser) {
            const excluded = new Set([...modes, ...categories.flatMap((category) => DEFAULT_CATEGORIES[category])]);
            parser = new Parser(this.config, excluded);
            this.subParsers.set(key, parser);
        }
        return parser;
    }
}

/**
 * Shifts all call positions (including nested calls) by the padding newline,
 * so they are offsets in the original text.
 *
 * @param calls The calls to adjust in place.
 * @returns The same calls.
 */
function unpad(calls: Call[]): Call[] {
    for (const call of calls) {
        call[2] = Math.max(0, call[2] - 1);
        if (call[0] === 'nest') {
            unpad(call[1][0] as Call[]);
        }
    }
    return calls;
}

/** Parsers are expensive to build; reuse one per configuration object. */
const parsers = new WeakMap<WikiConfig, Parser>();

/**
 * Parses DokuWiki text into calls (DokuWiki's instruction list).
 *
 * @param text The complete wiki page source.
 * @param config The wiki configuration; defaults to a stock DokuWiki.
 * @returns The calls in document order; positions are offsets in the text
 *     after line-ending normalisation.
 */
export function parse(text: string, config: WikiConfig = defaultConfig): Call[] {
    let parser = parsers.get(config);
    if (!parser) {
        parser = new Parser(config);
        parsers.set(config, parser);
    }
    return unpad(parser.parse(text));
}

/** Shared default configuration. */
const defaultConfig = createConfig();
