import { describe, expect, it } from 'vitest';
import { cleanID, createConfig, parse, resolvePageId, sectionID, toXhtml, type Call } from './index';

/**
 * Lists the call names of a parse result, flattening nested calls.
 *
 * @param calls The calls.
 * @returns The call names in order.
 */
function names(calls: Call[]): string[] {
    return calls.flatMap((call) => (call[0] === 'nest' ? ['nest', ...names(call[1][0] as Call[])] : [call[0]]));
}

describe('parse', () => {
    it('produces DokuWiki instructions with source offsets', () => {
        const calls = parse('====== Title ======\nSome **bold** text');
        expect(names(calls)).toEqual([
            'header', 'section_open', 'p_open', 'cdata', 'strong_open', 'cdata', 'strong_close', 'cdata', 'p_close',
            'section_close',
        ]);
        expect(calls[0]).toEqual(['header', ['Title', 1, 1], 0]);
        const strong = calls.find((call) => call[0] === 'strong_open') as Call;
        expect(strong[2]).toBe('====== Title ======\nSome '.length);
    });

    it('normalises Windows line endings', () => {
        expect(toXhtml('a\r\nb')).toContain('a\nb');
    });

    it('honours typography level 2 (single quotes)', () => {
        const config = createConfig({ typography: 2 });
        expect(toXhtml("it's 'quoted'", { config })).toContain('it’s ‘quoted’');
        expect(toXhtml("it's 'quoted'")).toContain('it&#039;s &#039;quoted&#039;');
    });
});

describe('ids', () => {
    it('cleans IDs like DokuWiki', () => {
        expect(cleanID('  Wiki:Some Page ')).toBe('wiki:some_page');
        expect(cleanID('Über/Größe')).toBe('ueber_groesse');
        expect(cleanID('ns:::page__x..')).toBe('ns:page_x');
        expect(cleanID('Café')).toBe('cafe');
    });

    it('builds unique section IDs', () => {
        const used: string[] = [];
        expect(sectionID('Intro', used)).toBe('intro');
        expect(sectionID('Intro', used)).toBe('intro1');
        expect(sectionID('123', used)).toBe('section123');
    });

    it('resolves relative page IDs and start pages', () => {
        const none = () => false;
        expect(resolvePageId('page', 'ns:current', 'start', none)).toBe('ns:page');
        expect(resolvePageId('..:other', 'a:b:current', 'start', none)).toBe('a:other');
        expect(resolvePageId(':root', 'ns:current', 'start', none)).toBe('root');
        expect(resolvePageId('ns:', '', 'start', none)).toBe('ns:start');
        expect(resolvePageId('ns:', '', 'start', (id) => id === 'ns:ns')).toBe('ns:ns');
        expect(resolvePageId('page#My Section', '', 'start', none)).toBe('page#my_section');
    });
});

describe('toXhtml preview extensions', () => {
    it('shows plugin macros and unknown plugin media syntax as placeholders', () => {
        const html = toXhtml('~~DISCUSSION~~ {{tag>foo bar}}', { labels: { pluginSyntax: 'Plugin' } });
        expect(html).toContain('<span class="dokuwiki-placeholder" title="Plugin">~~DISCUSSION~~</span>');
        expect(html).toContain('<span class="dokuwiki-placeholder" title="Plugin">{{tag&gt;foo bar}}</span>');
    });

    it('adds a table of contents when enabled and not disabled by ~~NOTOC~~', () => {
        const page = '====== A ======\n===== B =====\n==== C ====\n=== D ===\n';
        const html = toXhtml(page, { toc: true, labels: { toc: 'Contents' } });
        expect(html).toMatch(/^<div id="dw__toc" class="dw__toc">\n<h3 class="toggle">Contents<\/h3>/);
        expect(html).toContain('<a href="#c">C</a>');
        expect(html).not.toContain('<a href="#d">');
        expect(toXhtml(`${page}~~NOTOC~~`, { toc: true })).not.toContain('dw__toc');
        expect(toXhtml(page)).not.toContain('dw__toc');
    });

    it('uses the highlight callback for code with a language', () => {
        const html = toXhtml('<code php>\n$a\n</code>\n<code>\nplain\n</code>', {
            highlight: (code, language) => `<b>${language}:${code}</b>`,
        });
        expect(html).toContain('<pre class="code php"><b>php:$a</b></pre>');
        expect(html).toContain('<pre class="code">plain</pre>');
    });

    it('emits source positions on block elements when asked', () => {
        const html = toXhtml('== H ==\ntext\n  * item', { sourcePositions: true });
        expect(html).toContain('<h5 id="h" data-pos="0">');
        expect(html).toContain('<p data-pos="');
        expect(html).toContain('<ul data-pos="');
    });

    it('resolves links and media through the callbacks', () => {
        const html = toXhtml('[[other]] {{img.png?20}}', {
            pageId: 'ns:page',
            pageExists: () => false,
            pageUrl: (id) => `page:${id}`,
            mediaUrl: (id, size) => `media:${id}:${size.width ?? ''}`,
        });
        expect(html).toContain('<a href="page:ns:other" class="wikilink2" title="ns:other" rel="nofollow" data-wiki-id="ns:other">other</a>');
        expect(html).toContain('<img src="media:ns:img.png:20"');
    });
});
