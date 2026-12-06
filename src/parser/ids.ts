/**
 * Page and media ID handling, ported from DokuWiki's `inc/pageutils.php` and
 * `inc/File/*Resolver.php` for the default settings (`sepchar` = `_`,
 * `useslash` = 0, `deaccent` = 1, `autoplural` = 0).
 */

/** Letters DokuWiki's `deaccent` maps to more than their base letter. */
const SPECIAL_DEACCENTS: Readonly<Record<string, string>> = {
    ä: 'ae',
    ö: 'oe',
    ü: 'ue',
    ß: 'ss',
    æ: 'ae',
    œ: 'oe',
    ø: 'o',
    đ: 'd',
    ł: 'l',
    þ: 'th',
    ð: 'dh',
};

/**
 * Removes accents from lower-case letters, like DokuWiki's `Clean::deaccent()`
 * with its lower-case table.
 *
 * @param text Lower-case text.
 * @returns The text with accents removed.
 */
function deaccent(text: string): string {
    return text
        .replace(/[äöüßæœøđłþð]/g, (char) => SPECIAL_DEACCENTS[char])
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .normalize('NFC');
}

/**
 * Cleans a page or media ID like DokuWiki's `cleanID()`: lower case, special
 * characters replaced by `_`, separators normalised.
 *
 * @param rawId The ID as written in the source.
 * @returns The clean ID.
 */
export function cleanID(rawId: string): string {
    let id = rawId.trim().toLowerCase();
    id = id.replace(/;/g, ':').replace(/\//g, '_');
    id = deaccent(id);
    id = id.replace(/[^\p{L}\p{N}_:.\-]/gu, '_');
    id = id.replace(/_+/g, '_');
    id = id.replace(/:+/g, ':');
    id = id.replace(/^[:._-]+|[:._-]+$/g, '');
    id = id.replace(/:[:._-]+/g, ':');
    id = id.replace(/[:._-]+:/g, ':');
    return id;
}

/**
 * Returns the namespace of an ID, like DokuWiki's `getNS()`.
 *
 * @param id A page or media ID.
 * @returns The namespace, or `false` for IDs in the root namespace.
 */
export function getNS(id: string): string | false {
    const pos = id.lastIndexOf(':');
    return pos >= 0 ? id.slice(0, pos) : false;
}

/**
 * Returns an ID without its namespace, like DokuWiki's `noNS()`.
 *
 * @param id A page or media ID.
 * @returns The last ID segment.
 */
export function noNS(id: string): string {
    const pos = id.lastIndexOf(':');
    return pos >= 0 ? id.slice(pos + 1) : id;
}

/**
 * Returns the page name, or the namespace name for start pages, like
 * DokuWiki's `noNSorNS()`.
 *
 * @param id A page ID.
 * @param startPage Name of namespace start pages.
 * @returns The name to display.
 */
export function noNSorNS(id: string, startPage: string): string {
    const page = noNS(id);
    if (page === startPage || page === '') {
        const ns = getNS(id);
        const current = ns === false ? '' : noNS(ns);
        return current === '' ? startPage : current;
    }
    return page;
}

/**
 * Creates a section anchor ID from a heading, like DokuWiki's `sectionID()`.
 *
 * @param title The heading text.
 * @param check IDs already used in the document; the new ID is added. Pass
 *     `null` to skip the uniqueness check.
 * @returns The anchor ID.
 */
export function sectionID(title: string, check: string[] | null): string {
    let id = cleanID(title).replace(/[:.]/g, '');
    const stripped = id.replace(/^[0-9_-]+/, '');
    id = stripped === '' ? `section${id.replace(/[^0-9]+/g, '')}` : stripped;
    if (check) {
        let candidate = id;
        let suffix = 0;
        while (check.includes(candidate)) {
            candidate = id + ++suffix;
        }
        check.push(candidate);
        return candidate;
    }
    return id;
}

/** Callback telling whether a page exists, used to resolve namespace start pages. */
export type PageExists = (id: string) => boolean;

/**
 * Resolves relative IDs against a context page, like DokuWiki's `Resolver`.
 *
 * @param id The ID as written in a link.
 * @param contextId ID of the page containing the link (`''` if unknown).
 * @returns The absolute ID, not yet cleaned.
 */
function resolveRelative(id: string, contextId: string): string {
    const ns = getNS(contextId);
    const contextNS = ns === false ? '' : ns;
    id = id.replace(/;/g, ':');
    if (id !== '') {
        if (id.startsWith('~')) {
            id = `${contextId}:${id.slice(1)}`;
        }
        if (id.startsWith('.')) {
            id = id.replace(/^((?:\.+:)*)(\.+)(?=[^:.])/, '$1$2:');
            id = `${contextNS}:${id}`;
        }
        if (contextId !== '' && !id.includes(':')) {
            id = `${contextNS}:${id}`;
        }
    }
    id = id.replace(/\.+$/, '');
    if (id === '') {
        return '';
    }
    const trail = id.endsWith(':') ? ':' : '';
    const result: string[] = [];
    for (const part of id.split(':')) {
        if (part === '.' || part === '') {
            continue;
        }
        if (part === '..') {
            result.pop();
            continue;
        }
        result.push(part);
    }
    return result.join(':') + trail;
}

/**
 * Resolves a page ID from a link, like DokuWiki's `PageResolver`: relative
 * IDs, namespace start pages and the `#section` part.
 *
 * @param id The ID as written in the link, possibly with `#section`.
 * @param contextId ID of the page containing the link.
 * @param startPage Name of namespace start pages.
 * @param pageExists Tells whether a page exists, for start page resolution.
 * @returns The clean, absolute ID, with the cleaned section appended.
 */
export function resolvePageId(id: string, contextId: string, startPage: string, pageExists: PageExists): string {
    let hash = '';
    const hashPos = id.indexOf('#');
    if (hashPos >= 0) {
        hash = cleanID(id.slice(hashPos + 1));
        id = id.slice(0, hashPos);
    }
    if (id !== '') {
        id = resolveRelative(id, contextId);
        if (id !== '' && id.endsWith(':')) {
            const nsName = noNS(cleanID(id));
            if (pageExists(cleanID(id + startPage))) {
                id = id + startPage;
            } else if (pageExists(cleanID(id + nsName))) {
                id = id + nsName;
            } else if (pageExists(cleanID(id.slice(0, -1)))) {
                id = id.slice(0, -1);
            } else {
                id = id + startPage;
            }
        }
    } else {
        id = contextId;
    }
    id = cleanID(id);
    return hash !== '' ? `${id}#${hash}` : id;
}

/**
 * Resolves a media ID from a media reference, like DokuWiki's `MediaResolver`.
 *
 * @param id The ID as written in the source.
 * @param contextId ID of the page containing the reference.
 * @returns The clean, absolute media ID.
 */
export function resolveMediaId(id: string, contextId: string): string {
    return cleanID(resolveRelative(id, contextId));
}
