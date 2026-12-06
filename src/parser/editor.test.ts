import { describe, expect, it } from 'vitest';
import { buildWikiConfig, createConfig, extractOutline, normalizeLineEnds, parse, parseConfFile, parsePhpConf, toXhtml } from './index';

describe('plugin syntax', () => {
    it('marks plugin tags and renders the content between them', () => {
        const html = toXhtml('<WRAP important>\n**Bold** <color red>text</color> <clear/>\n</WRAP>');
        expect(html).toContain('<span class="dokuwiki-placeholder plugintag" title="Plugin tag (its effect is not shown in the preview)">&lt;WRAP important&gt;</span>');
        expect(html).toContain('<strong>Bold</strong>');
        expect(html).toContain('&lt;color red&gt;</span>text<span');
        expect(html).toContain('&lt;clear/&gt;</span>');
        expect(html).toContain('&lt;/WRAP&gt;</span>');
    });

    it('leaves HTML tags and unpaired tags as text, like DokuWiki', () => {
        const html = toXhtml('<b>bold</b> <Enter> <SPAN>x</SPAN> <sub>s</sub>');
        expect(html).not.toContain('plugintag');
        expect(html).toContain('&lt;b&gt;bold&lt;/b&gt; &lt;Enter&gt; &lt;SPAN&gt;x&lt;/SPAN&gt; <sub>s</sub>');
    });
});

describe('language', () => {
    it('uses the quote characters of the wiki language', () => {
        expect(toXhtml('"Hallo"', { config: createConfig({ language: 'de' }) })).toContain('„Hallo“');
        expect(toXhtml('"Salut"', { config: createConfig({ language: 'fr' }) })).toContain('“Salut”');
        expect(toXhtml('"Hi"', { config: createConfig({ language: 'xx' }) })).toContain('“Hi”');
    });
});

describe('wiki configuration files', () => {
    it('parses conf files like linesToHash', () => {
        expect(parseConfFile('﻿# comment\nPHP  Hypertext # trailing\nC\\#  Sharp\n\nAMP &#38;\nEMPTY\n')).toEqual({
            PHP: 'Hypertext',
            'C#': 'Sharp',
            AMP: '&#38;',
            EMPTY: '',
        });
    });

    it('reads scalar settings from PHP files without executing them', () => {
        const settings = parsePhpConf(`<?php
$conf['lang'] = 'de';
$conf['typography'] = 2;
$conf['start']  = "home";
$conf['title'] = 'It\\'s mine';
$conf['useacl'] = true;
$conf['plugin']['x']['y'] = 'ignored';
$conf['superuser'] = '@admin'; // comment
`);
        expect(settings).toEqual({ lang: 'de', typography: '2', start: 'home', title: "It's mine", useacl: '1', superuser: '@admin' });
    });

    it('merges defaults and local files like the config cascade', () => {
        const files: Record<string, string> = {
            'local.php': "<?php\n$conf['lang'] = 'de';\n$conf['maxtoclevel'] = 4;\n",
            'acronyms.local.conf': 'PHP\nDW DokuWiki\n',
            'interwiki.local.conf': 'MyWiki https://example.org/{NAME}\n',
            'scheme.local.conf': '!telnet\nmatrix\n',
        };
        const { config } = buildWikiConfig((file) => files[file]);
        expect(config.language).toBe('de');
        expect(config.maxTocLevel).toBe(4);
        expect(config.acronyms.PHP).toBeUndefined();
        expect(config.acronyms.DW).toBe('DokuWiki');
        expect(config.acronyms.HTML).toBeDefined();
        expect(config.interwiki.mywiki).toBe('https://example.org/{NAME}');
        expect(config.interwiki.wp).toBeDefined();
        expect(config.schemes).toContain('matrix');
        expect(config.schemes).not.toContain('telnet');
    });
});

describe('outline', () => {
    const text = normalizeLineEnds(
        '====== Top ======\r\nSee [[ wiki:syntax |x]] and [[#Top]] {{ img.png?50|c}}.\r\n\r\n  * a [[.:rel]]\r\n  * b\r\n\r\n' +
            '> q [[quoted]]\r\n> more\r\n\r\n===== Sub =====\r\n<code php>\r\nx\r\n</code>\r\n^ h ^\r\n| [[tbl]] |\r\n((fn [[foot]]))\r\n',
    );
    const outline = extractOutline(parse(text), text);

    it('lists the headings with anchors and offsets', () => {
        expect(outline.headings.map(({ title, level, anchor }) => [title, level, anchor])).toEqual([
            ['Top', 1, 'top'],
            ['Sub', 2, 'sub'],
        ]);
        expect(text.slice(outline.headings[1].start, outline.headings[1].end)).toBe('===== Sub =====');
    });

    it('finds the link targets in lists, quotes, tables and footnotes', () => {
        expect(outline.links.map((link) => [link.kind, link.target, text.slice(link.start, link.end)])).toEqual([
            ['page', 'wiki:syntax', 'wiki:syntax'],
            ['section', 'Top', '#Top'],
            ['media', 'img.png', 'img.png'],
            ['page', '.:rel', '.:rel'],
            ['page', 'quoted', 'quoted'],
            ['page', 'tbl', 'tbl'],
            ['page', 'foot', 'foot'],
        ]);
    });

    it('finds foldable blocks', () => {
        expect(outline.blocks.map((block) => text.slice(block.start, block.end + 1))).toEqual([
            '  * a [[.:rel]]\n  * b',
            '> q [[quoted]]\n> more',
            '<code php>\nx\n</code>',
            '^ h ^\n| [[tbl]] |',
        ]);
    });
});
