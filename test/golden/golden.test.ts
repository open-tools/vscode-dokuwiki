/**
 * Golden tests: the built-in renderer must produce the same XHTML as a real
 * DokuWiki for every `cases/*.txt` file. The expected `*.html` files are
 * created with `test/golden/render.sh --all` (stock DokuWiki in Docker).
 *
 * Known, intended differences are normalised away before comparing:
 * section edit markers, URLs (href/src), data attributes, media file sizes
 * in link titles, and the markup
 * inside highlighted code blocks (DokuWiki uses GeSHi, the preview uses
 * highlight.js).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toXhtml } from '../../src/parser';

const casesDir = join(__dirname, 'cases');

/** Pages and media that exist in the stock DokuWiki used for rendering. */
const PAGES = new Set(['wiki:syntax', 'wiki:dokuwiki', 'wiki:welcome', 'playground:playground']);
const MEDIA = new Set(['wiki:dokuwiki-128.png', 'wiki:dokuwiki.svg']);

/**
 * Decodes the HTML entities that occur in code blocks.
 *
 * @param text Escaped text.
 * @returns The decoded text.
 */
function decodeEntities(text: string): string {
    return text
        .replace(/&#0?39;|&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
        .replace(/&amp;/g, '&');
}

/**
 * Removes the intended differences between DokuWiki's and the preview's output.
 *
 * @param html Rendered HTML.
 * @returns Normalised HTML for comparison.
 */
function normalize(html: string): string {
    return html
        .replace(/<!-- EDIT\{.*?\} -->/g, '')
        .replace(/ (href|src)="[^"]*"/g, ' $1=""')
        .replace(/ data-[\w-]+="[^"]*"/g, '')
        .replace(/ \(\d+(?:\.\d+)?\s[KMGT]?B\)"/g, '"')
        .replace(/ ?\bsectionedit\d+/g, '')
        .replace(/ class=""/g, '')
        .replace(/<pre class="([^"]*)">([\s\S]*?)<\/pre>/g, (_, cls: string, body: string) =>
            `<pre class="${cls}">${decodeEntities(body.replace(/<[^>]+>/g, ''))}</pre>`,
        )
        .split('\n')
        .map((line) => line.replace(/\s+$/, ''))
        .filter((line) => line !== '')
        .join('\n');
}

describe('golden files rendered by DokuWiki', () => {
    const cases = readdirSync(casesDir).filter((file) => file.endsWith('.txt'));
    it.each(cases)('%s', (file) => {
        const source = readFileSync(join(casesDir, file), 'utf8');
        const expected = readFileSync(join(casesDir, file.replace(/\.txt$/, '.html')), 'utf8');
        const actual = toXhtml(source, {
            pageExists: (id) => PAGES.has(id),
            mediaExists: (id) => MEDIA.has(id),
            pageUrl: (id, params) => `/bin/${id}${params ? `?${params}` : ''}`,
        });
        expect(normalize(actual)).toBe(normalize(expected));
    });
});
