import { describe, expect, it } from 'vitest';
import { postProcess } from './serverHtml';

/** Source text of the fixture. */
const TEXT = '====== Ä Hi ======\n"Quote" [[wiki:syntax#intro|x]] [[missing]] {{wiki:dokuwiki-128.png?50}}\n\n===== Two =====\nText';

/** What DokuWiki 2026-07-14c returns for {@link TEXT} through plugin.renderapi.render (lang = de). */
const SERVER_HTML = `
<h1 class="sectionedit1" id="ae_hi">Ä Hi</h1>
<div class="level1">

<p>
„Quote“ <a href="/wiki:syntax#intro" class="wikilink1" title="wiki:syntax" data-wiki-id="wiki:syntax">x</a> <a href="/playground:missing" class="wikilink2" title="playground:missing" rel="nofollow" data-wiki-id="playground:missing">missing</a> <a href="/_detail/wiki:dokuwiki-128.png?id=playground%3Aplayground" class="media" title="wiki:dokuwiki-128.png"><img src="/_media/wiki:dokuwiki-128.png?w=50&amp;tok=e35a10" class="media" loading="lazy" alt="" width="50" /></a>
</p>

</div>
<!-- EDIT{&quot;target&quot;:&quot;section&quot;,&quot;name&quot;:&quot;\\u00c4 Hi&quot;,&quot;hid&quot;:&quot;ae_hi&quot;,&quot;codeblockOffset&quot;:0,&quot;secid&quot;:1,&quot;range&quot;:&quot;1-94&quot;} -->
<h2 class="sectionedit2" id="two">Two</h2>
<div class="level2">

<p>
Text
</p>

</div>
<!-- EDIT{&quot;target&quot;:&quot;section&quot;,&quot;name&quot;:&quot;Two&quot;,&quot;hid&quot;:&quot;two&quot;,&quot;codeblockOffset&quot;:0,&quot;secid&quot;:2,&quot;range&quot;:&quot;95-&quot;} -->
`;

describe('server output', () => {
    const html = postProcess(SERVER_HTML, 'https://wiki.example.org/sub/', TEXT);

    it('makes URLs absolute on the server', () => {
        expect(html).toContain('href="https://wiki.example.org/wiki:syntax#intro"');
        expect(html).toContain('src="https://wiki.example.org/_media/wiki:dokuwiki-128.png?w=50&amp;tok=e35a10"');
    });

    it('marks page and media links for navigation', () => {
        expect(html).toContain('data-wiki-id="wiki:syntax"');
        expect(html).toContain('data-wiki-id="playground:missing"');
        expect(html).toContain('title="wiki:dokuwiki-128.png" data-media-id="wiki:dokuwiki-128.png"');
    });

    it('maps headings to source lines through the byte ranges of the edit markers', () => {
        expect(html).toContain('<h1 data-line="0" class="sectionedit1"');
        expect(html).toContain('<h2 data-line="3" class="sectionedit2"');
        expect(html).not.toContain('<!-- EDIT');
    });

    it('falls back to the anchor IDs for headings without an edit marker', () => {
        const single = postProcess('<h1 class="sectionedit1" id="only">Only</h1>\n<h4 id="deep">Deep</h4>', 'https://w.example/', '', new Map([['only', 2], ['deep', 7]]));
        expect(single).toBe('<h1 data-line="2" class="sectionedit1" id="only">Only</h1>\n<h4 data-line="7" id="deep">Deep</h4>');
    });

    it('adds section anchors for older DokuWiki versions without data-wiki-id', () => {
        const old = postProcess('<a href="/doku.php?id=a:b#sec" class="wikilink1" title="a:b">b</a>', 'https://w.example/', '');
        expect(old).toContain('data-wiki-id="a:b" data-wiki-section="sec"');
        expect(old).toContain('href="https://w.example/doku.php?id=a:b#sec"');
    });
});
