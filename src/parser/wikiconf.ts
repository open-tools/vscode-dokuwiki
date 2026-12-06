import { createConfig, type WikiConfig } from './config';
import { DEFAULT_ACRONYMS, DEFAULT_ENTITIES, DEFAULT_INTERWIKI, DEFAULT_SCHEMES, DEFAULT_SMILEYS } from './defaults';

/**
 * Reads a DokuWiki installation's configuration files without executing
 * PHP: the `*.conf` files of the config cascade and the `$conf[…]` settings
 * of `dokuwiki.php`, `local.php` and `local.protected.php`.
 */

/** Files of the `conf` folder that {@link buildWikiConfig} reads. */
export const WIKI_CONF_FILES = [
    'dokuwiki.php',
    'local.php',
    'local.protected.php',
    'acronyms.conf',
    'acronyms.local.conf',
    'entities.conf',
    'entities.local.conf',
    'interwiki.conf',
    'interwiki.local.conf',
    'scheme.conf',
    'scheme.local.conf',
    'smileys.conf',
    'smileys.local.conf',
] as const;

/** Name of one of the {@link WIKI_CONF_FILES}. */
export type WikiConfFile = (typeof WIKI_CONF_FILES)[number];

/** Result of {@link buildWikiConfig}. */
export interface WikiConfResult {
    /** The configuration for parser and renderer. */
    config: WikiConfig;
    /** All scalar `$conf` settings found, as strings (for example `fnencode`). */
    settings: Readonly<Record<string, string>>;
}

/**
 * Parses a `key value` configuration file like DokuWiki's `linesToHash()`.
 *
 * @param text The file content.
 * @param lower Whether keys are converted to lower case.
 * @returns The entries in file order.
 */
export function parseConfFile(text: string, lower = false): Record<string, string> {
    const result: Record<string, string> = {};
    for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const line = raw
            .replace(/(?<![&\\])#.*$/, '')
            .replace(/\\#/g, '#')
            .trim();
        if (line === '') {
            continue;
        }
        const match = /^(\S+)(?:\s+(.*))?$/.exec(line) as RegExpExecArray;
        result[lower ? match[1].toLowerCase() : match[1]] = match[2] ?? '';
    }
    return result;
}

/**
 * Extracts the scalar settings from a DokuWiki PHP configuration file such
 * as `local.php`. Only plain assignments `$conf['key'] = value;` with a
 * string, number or boolean value are read; anything else is ignored.
 *
 * @param text The PHP file content.
 * @returns The settings as strings (`true` → `'1'`, `false` → `''`).
 */
export function parsePhpConf(text: string): Record<string, string> {
    const result: Record<string, string> = {};
    const assignment = /^\s*\$conf\['([^'\]]+)'\]\s*=\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false)\s*;/gim;
    for (const [, key, value] of text.matchAll(assignment)) {
        result[key] = phpScalar(value);
    }
    return result;
}

/**
 * Converts a PHP scalar literal into its string value.
 *
 * @param literal A quoted string, number or boolean literal.
 * @returns The value as a string.
 */
function phpScalar(literal: string): string {
    if (literal.startsWith("'")) {
        return literal.slice(1, -1).replace(/\\(['\\])/g, '$1');
    }
    if (literal.startsWith('"')) {
        return literal.slice(1, -1).replace(/\\(["\\$])/g, '$1').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    }
    const lower = literal.toLowerCase();
    return lower === 'true' ? '1' : lower === 'false' ? '' : literal;
}

/**
 * Builds the wiki configuration from the files of a DokuWiki `conf` folder.
 * Missing default files fall back to the built-in stock defaults (the
 * official Docker image, for example, keeps them out of the `conf` folder);
 * local files are merged on top, as DokuWiki's config cascade does.
 *
 * @param read Returns the content of a conf file, or `undefined` if it does not exist.
 * @returns The configuration and the raw main settings.
 */
export function buildWikiConfig(read: (file: WikiConfFile) => string | undefined): WikiConfResult {
    const settings: Record<string, string> = {};
    for (const file of ['dokuwiki.php', 'local.php', 'local.protected.php'] as const) {
        const text = read(file);
        if (text !== undefined) {
            Object.assign(settings, parsePhpConf(text));
        }
    }
    const defaults = createConfig();
    const number = (key: string, fallback: number): number => {
        const value = Number.parseInt(settings[key] ?? '', 10);
        return Number.isNaN(value) ? fallback : value;
    };
    const typography = number('typography', defaults.typography);
    const config = createConfig({
        language: settings.lang || defaults.language,
        typography: typography === 0 || typography === 2 ? typography : 1,
        startPage: settings.start || defaults.startPage,
        maxTocLevel: number('maxtoclevel', defaults.maxTocLevel),
        topTocLevel: number('toptoclevel', defaults.topTocLevel),
        tocMinHeads: number('tocminheads', defaults.tocMinHeads),
        acronyms: cascadeHash(read, 'acronyms', DEFAULT_ACRONYMS),
        entities: cascadeHash(read, 'entities', DEFAULT_ENTITIES),
        interwiki: cascadeHash(read, 'interwiki', DEFAULT_INTERWIKI, true),
        smileys: cascadeHash(read, 'smileys', DEFAULT_SMILEYS),
        schemes: cascadeSchemes(read),
    });
    return { config, settings };
}

/**
 * Reads a hash-type configuration (`<name>.conf` + `<name>.local.conf`) like
 * DokuWiki's `retrieveConfig()` with `confToHash`: later files override
 * earlier ones, and entries with an empty value are dropped.
 *
 * @param read Returns the content of a conf file.
 * @param name The configuration name, such as `acronyms`.
 * @param fallback The stock defaults, used when `<name>.conf` is missing.
 * @param lower Whether keys are converted to lower case.
 * @returns The combined entries.
 */
function cascadeHash(
    read: (file: WikiConfFile) => string | undefined,
    name: 'acronyms' | 'entities' | 'interwiki' | 'smileys',
    fallback: Readonly<Record<string, string>>,
    lower = false,
): Record<string, string> {
    const base = read(`${name}.conf`);
    const local = read(`${name}.local.conf`);
    const combined: Record<string, string> = {
        ...(base === undefined ? fallback : parseConfFile(base, lower)),
        ...(local === undefined ? {} : parseConfFile(local, lower)),
    };
    return Object.fromEntries(Object.entries(combined).filter(([, value]) => value !== ''));
}

/**
 * Reads the URL schemes like DokuWiki's `getSchemes()`: one scheme per line,
 * and a line `!scheme` in the local file removes a default scheme.
 *
 * @param read Returns the content of a conf file.
 * @returns The schemes.
 */
function cascadeSchemes(read: (file: WikiConfFile) => string | undefined): string[] {
    const base = read('scheme.conf');
    let schemes = base === undefined ? [...DEFAULT_SCHEMES] : base.split(/\r?\n/).map((line) => line.trim());
    for (const line of (read('scheme.local.conf') ?? '').split(/\r?\n/)) {
        if (line.startsWith('!')) {
            const removed = line.slice(1).trim();
            schemes = schemes.filter((scheme) => scheme !== removed);
        } else {
            schemes.push(line.trim());
        }
    }
    return schemes.filter((scheme) => scheme !== '' && !scheme.startsWith('#'));
}
