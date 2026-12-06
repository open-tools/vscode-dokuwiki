import { DEFAULT_ACRONYMS, DEFAULT_ENTITIES, DEFAULT_INTERWIKI, DEFAULT_SCHEMES, DEFAULT_SMILEYS } from './defaults';

/**
 * The subset of DokuWiki's configuration that influences parsing and
 * rendering. Defaults match a stock DokuWiki installation.
 */
export interface WikiConfig {
    /** Language code of the wiki (`lang`); selects the typographic quote characters. */
    language: string;
    /** Smart quote conversion: 0 = off, 1 = double quotes, 2 = all quotes (`typography`). */
    typography: 0 | 1 | 2;
    /** Name of namespace start pages (`start`). */
    startPage: string;
    /** Highest heading level included in the table of contents (`maxtoclevel`). */
    maxTocLevel: number;
    /** Lowest heading level included in the table of contents (`toptoclevel`). */
    topTocLevel: number;
    /** Minimum number of headings before a table of contents is shown (`tocminheads`). */
    tocMinHeads: number;
    /** Text entities and their replacement (entities.conf). */
    entities: Readonly<Record<string, string>>;
    /** Smileys and their image file names (smileys.conf). */
    smileys: Readonly<Record<string, string>>;
    /** Acronyms and their explanations (acronyms.conf). */
    acronyms: Readonly<Record<string, string>>;
    /** Interwiki shortcuts and their URL templates (interwiki.conf). */
    interwiki: Readonly<Record<string, string>>;
    /** URL schemes recognised for external links (scheme.conf). */
    schemes: readonly string[];
}

/**
 * Creates the configuration of a stock DokuWiki, optionally with overrides.
 *
 * @param overrides Settings that differ from the DokuWiki defaults.
 * @returns A complete configuration object.
 */
export function createConfig(overrides: Partial<WikiConfig> = {}): WikiConfig {
    return {
        language: 'en',
        typography: 1,
        startPage: 'start',
        maxTocLevel: 3,
        topTocLevel: 1,
        tocMinHeads: 3,
        entities: DEFAULT_ENTITIES,
        smileys: DEFAULT_SMILEYS,
        acronyms: DEFAULT_ACRONYMS,
        interwiki: DEFAULT_INTERWIKI,
        schemes: DEFAULT_SCHEMES,
        ...overrides,
    };
}
