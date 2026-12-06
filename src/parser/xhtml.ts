import { createConfig, type WikiConfig } from './config';
import { LANGUAGE_QUOTES } from './defaults';
import { cleanID, noNS, noNSorNS, resolveMediaId, resolvePageId, sectionID } from './ids';
import type { Call, MediaParams } from './types';

/**
 * XHTML renderer, ported from DokuWiki's `inc/parser/xhtml.php`. The output
 * follows DokuWiki's markup and CSS classes. Things that need a wiki server
 * (page existence, media files, URLs) are supplied through
 * {@link RenderOptions} callbacks.
 */

/** User-facing texts used in the output; pass translated strings. */
export interface RenderLabels {
    doublequoteopening: string;
    doublequoteclosing: string;
    singlequoteopening: string;
    singlequoteclosing: string;
    apostrophe: string;
    /** Heading of the table of contents. */
    toc: string;
    /** Title of the download link of named code blocks. */
    download: string;
    /** Tooltip of placeholders for syntax that needs a DokuWiki plugin. */
    pluginSyntax: string;
    /** Tooltip of plugin tags; the text between them is rendered without the plugin's effect. */
    pluginTag: string;
    /** Tooltip of placeholders for RSS feeds, which the preview does not fetch. */
    rssFeed: string;
}

/** English defaults of the {@link RenderLabels}, matching DokuWiki's English language file. */
export const DEFAULT_LABELS: RenderLabels = {
    doublequoteopening: '“',
    doublequoteclosing: '”',
    singlequoteopening: '‘',
    singlequoteclosing: '’',
    apostrophe: '’',
    toc: 'Table of Contents',
    download: 'Download Snippet',
    pluginSyntax: 'Plugin syntax (not rendered in the preview)',
    pluginTag: 'Plugin tag (its effect is not shown in the preview)',
    rssFeed: 'RSS feed (not loaded in the preview)',
};

/**
 * Returns the typographic quote characters of a language.
 *
 * @param language A DokuWiki language code such as `de` or `pt-br`.
 * @returns The quote labels; English ones for unknown languages.
 */
function quoteLabels(language: string): Partial<RenderLabels> {
    const quotes = LANGUAGE_QUOTES[language];
    if (!quotes) {
        return {};
    }
    const [doublequoteopening, doublequoteclosing, singlequoteopening, singlequoteclosing, apostrophe] = quotes;
    return { doublequoteopening, doublequoteclosing, singlequoteopening, singlequoteclosing, apostrophe };
}

/** Options of {@link renderXhtml}. */
export interface RenderOptions {
    /** The wiki configuration; defaults to a stock DokuWiki. */
    config?: WikiConfig;
    /** ID of the rendered page, used to resolve relative links (`''` if unknown). */
    pageId?: string;
    /** Tells whether a page exists; missing pages get DokuWiki's red link style. */
    pageExists?: (id: string) => boolean;
    /** Tells whether a media file exists. */
    mediaExists?: (id: string) => boolean;
    /** Builds the URL of a wiki page. */
    pageUrl?: (id: string, params: string) => string;
    /** Builds the URL of a media file, or `undefined` to use DokuWiki's fetch URL. */
    mediaUrl?: (id: string, size: { width: string | null; height: string | null }) => string | undefined;
    /** Builds the URL of a smiley image file. */
    smileyUrl?: (file: string) => string;
    /**
     * Highlights code; returns HTML or `undefined` to fall back to escaped text.
     *
     * @param code The code to highlight.
     * @param language The language name as written in DokuWiki (GeSHi names).
     */
    highlight?: (code: string, language: string) => string | undefined;
    /** Translated texts. */
    labels?: Partial<RenderLabels>;
    /** Whether to put a table of contents in front of the page, as DokuWiki's templates do. */
    toc?: boolean;
    /** Whether block elements get `data-pos` attributes with their source offset. */
    sourcePositions?: boolean;
}

/** MIME types by file extension (subset of DokuWiki's mime.conf). */
const MIME_TYPES: Readonly<Record<string, string>> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    png: 'image/png',
    webp: 'image/webp',
    ico: 'image/vnd.microsoft.icon',
    svg: 'image/svg+xml',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    wav: 'audio/wav',
    webm: 'video/webm',
    ogv: 'video/ogg',
    mp4: 'video/mp4',
    pdf: 'application/pdf',
};

/**
 * Determines extension and MIME type of a file name, like DokuWiki's `mimetype()`.
 *
 * @param file A file name, media ID or URL.
 * @returns The lower-case extension (or `''`) and the MIME type (or `''`).
 */
function mimetype(file: string): [string, string] {
    const match = /\.([^./\\:?#]+)(?:[?#].*)?$/.exec(file);
    const ext = match ? match[1].toLowerCase() : '';
    return [ext, MIME_TYPES[ext] ?? ''];
}

/**
 * Escapes text for HTML like DokuWiki's `hsc()`.
 *
 * @param text The raw text.
 * @returns The escaped text.
 */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * Encodes a string like PHP's `rawurlencode()`.
 *
 * @param text The text to encode.
 * @returns The percent-encoded text.
 */
function rawurlencode(text: string): string {
    return encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Encodes every character as a numeric HTML entity, like DokuWiki's default
 * `mailguard = hex` obfuscation (`Conversion::toHtml()`).
 *
 * @param text The e-mail address.
 * @returns The encoded address.
 */
function entityEncode(text: string): string {
    return Array.from(text, (c) => `&#${c.codePointAt(0) as number};`).join('');
}

/** Link description passed to {@link XhtmlRenderer.formatLink}. */
interface LinkSpec {
    url: string;
    name: string;
    title: string;
    class: string;
    rel?: string;
    more?: string;
}

/** Table of contents entry. */
interface TocItem {
    hid: string;
    title: string;
    level: number;
}

/** Renders one call list; one instance per document. */
class XhtmlRenderer {
    private doc = '';
    private store = '';
    private readonly footnotes = new Map<number, string>();
    private fnid = 0;
    private readonly headers: string[] = [];
    private readonly toc: TocItem[] = [];
    private showToc = true;
    private rowCounter = 0;
    private cellCounter = 0;
    private readonly config: WikiConfig;
    private readonly labels: RenderLabels;
    private readonly pageId: string;

    /**
     * @param options The rendering options.
     */
    public constructor(private readonly options: RenderOptions) {
        this.config = options.config ?? createConfig();
        this.labels = { ...DEFAULT_LABELS, ...quoteLabels(this.config.language), ...options.labels };
        this.pageId = options.pageId ?? '';
    }

    /**
     * Renders a complete document.
     *
     * @param calls The calls produced by the parser.
     * @returns The HTML fragment.
     */
    public render(calls: Call[]): string {
        this.renderCalls(calls);
        this.documentEnd();
        return this.doc;
    }

    /**
     * Renders a list of calls, including nested ones.
     *
     * @param calls The calls to render.
     */
    private renderCalls(calls: Call[]): void {
        for (const [name, args, pos] of calls) {
            this.renderCall(name, args, pos);
        }
    }

    /**
     * Renders one call.
     *
     * @param name The call name.
     * @param args The call arguments.
     * @param pos Source offset of the call.
     */
    private renderCall(name: string, args: unknown[], pos: number): void {
        const a = args as never[];
        switch (name) {
            case 'nest':
                this.renderCalls(a[0] as Call[]);
                break;
            case 'header':
                this.header(a[0] as string, a[1] as number, pos);
                break;
            case 'section_open':
                this.doc += `<div class="level${a[0] as number}">\n`;
                break;
            case 'section_close':
                this.doc += '\n</div>\n';
                break;
            case 'cdata':
            case 'unformatted':
                this.doc += escapeHtml(a[0] as string);
                break;
            case 'p_open':
                this.doc += `\n<p${this.posAttr(pos)}>\n`;
                break;
            case 'p_close':
                this.doc += '\n</p>\n';
                break;
            case 'linebreak':
                this.doc += '<br/>\n';
                break;
            case 'hr':
                this.doc += `<hr${this.posAttr(pos)} />\n`;
                break;
            case 'strong_open':
                this.doc += '<strong>';
                break;
            case 'strong_close':
                this.doc += '</strong>';
                break;
            case 'emphasis_open':
                this.doc += '<em>';
                break;
            case 'emphasis_close':
            case 'underline_close':
                this.doc += '</em>';
                break;
            case 'underline_open':
                this.doc += '<em class="u">';
                break;
            case 'monospace_open':
                this.doc += '<code>';
                break;
            case 'monospace_close':
                this.doc += '</code>';
                break;
            case 'subscript_open':
                this.doc += '<sub>';
                break;
            case 'subscript_close':
                this.doc += '</sub>';
                break;
            case 'superscript_open':
                this.doc += '<sup>';
                break;
            case 'superscript_close':
                this.doc += '</sup>';
                break;
            case 'deleted_open':
                this.doc += '<del>';
                break;
            case 'deleted_close':
                this.doc += '</del>';
                break;
            case 'footnote_open':
                this.store = this.doc;
                this.doc = '';
                break;
            case 'footnote_close':
                this.footnoteClose();
                break;
            case 'listu_open':
                this.doc += `<ul${this.posAttr(pos)}>\n`;
                break;
            case 'listu_close':
                this.doc += '</ul>\n';
                break;
            case 'listo_open':
                this.doc += `<ol${this.posAttr(pos)}>\n`;
                break;
            case 'listo_close':
                this.doc += '</ol>\n';
                break;
            case 'listitem_open':
                this.doc += `<li class="level${a[0] as number}${a[1] ? ' node' : ''}"${this.posAttr(pos)}>`;
                break;
            case 'listitem_close':
                this.doc += '</li>\n';
                break;
            case 'listcontent_open':
                this.doc += '<div class="li">';
                break;
            case 'listcontent_close':
                this.doc += '</div>\n';
                break;
            case 'quote_open':
                this.doc += `<blockquote${this.posAttr(pos)}><div class="no">\n`;
                break;
            case 'quote_close':
                this.doc += '</div></blockquote>\n';
                break;
            case 'preformatted':
                this.doc += `<pre class="code"${this.posAttr(pos)}>${escapeHtml(a[0] as string).replace(/^[\n\r]+|[\n\r]+$/g, '')}</pre>\n`;
                break;
            case 'code':
            case 'file':
                this.highlight(name, a[0] as string, a[1] as string | null, a[2] as string | null, pos);
                break;
            case 'acronym':
                this.acronym(a[0] as string);
                break;
            case 'smiley':
                this.smiley(a[0] as string);
                break;
            case 'entity':
                this.doc += this.config.entities[a[0] as string] ?? escapeHtml(a[0] as string);
                break;
            case 'multiplyentity':
                this.doc += `${a[0] as string}&times;${a[1] as string}`;
                break;
            case 'singlequoteopening':
            case 'singlequoteclosing':
            case 'apostrophe':
            case 'doublequoteopening':
            case 'doublequoteclosing':
                this.doc += this.labels[name];
                break;
            case 'locallink':
                this.locallink(a[0] as string, a[1] as string | MediaParams | null);
                break;
            case 'internallink':
                this.internallink(a[0] as string, a[1] as string | MediaParams | null);
                break;
            case 'externallink':
                this.externallink(a[0] as string, a[1] as string | MediaParams | null);
                break;
            case 'interwikilink':
                this.interwikilink(a[1] as string | MediaParams | null, a[2] as string, a[3] as string);
                break;
            case 'windowssharelink':
                this.windowssharelink(a[0] as string, a[1] as string | MediaParams | null);
                break;
            case 'emaillink':
                this.emaillink(a[0] as string, a[1] as string | MediaParams | null);
                break;
            case 'internalmedia':
                this.internalmedia(a as unknown as MediaArgs);
                break;
            case 'externalmedia':
                this.externalmedia(a as unknown as MediaArgs);
                break;
            case 'rss':
                this.doc += `<div class="dokuwiki-placeholder" title="${escapeHtml(this.labels.rssFeed)}">RSS: ${escapeHtml(a[0] as string)}</div>\n`;
                break;
            case 'macro':
                this.placeholder(a[0] as string);
                break;
            case 'plugintag':
                this.doc += `<span class="dokuwiki-placeholder plugintag" title="${escapeHtml(this.labels.pluginTag)}">${escapeHtml(a[0] as string)}</span>`;
                break;
            case 'table_open':
                this.rowCounter = 0;
                this.doc += `<div class="table"${this.posAttr(pos)}><table class="inline">\n`;
                break;
            case 'table_close':
                this.doc += '</table></div>\n';
                break;
            case 'tablethead_open':
                this.doc += '\t<thead>\n';
                break;
            case 'tablethead_close':
                this.doc += '\t</thead>\n';
                break;
            case 'tablerow_open':
                this.cellCounter = 0;
                this.doc += `\t<tr class="row${this.rowCounter++}"${this.posAttr(pos)}>\n\t\t`;
                break;
            case 'tablerow_close':
                this.doc += '\n\t</tr>\n';
                break;
            case 'tableheader_open':
                this.tableCellOpen('th', a[0] as number, a[1] as string | null, a[2] as number);
                break;
            case 'tableheader_close':
                this.doc += '</th>';
                break;
            case 'tablecell_open':
                this.tableCellOpen('td', a[0] as number, a[1] as string | null, a[2] as number);
                break;
            case 'tablecell_close':
                this.doc += '</td>';
                break;
            case 'notoc':
                this.showToc = false;
                break;
            default:
                // nocache, document markers and unknown calls produce no output
                break;
        }
    }

    /**
     * Builds a `data-pos` attribute if source positions are enabled.
     *
     * @param pos Source offset.
     * @returns The attribute with a leading space, or `''`.
     */
    private posAttr(pos: number): string {
        return this.options.sourcePositions ? ` data-pos="${pos}"` : '';
    }

    /**
     * Renders a heading and records it for the table of contents.
     *
     * @param text The heading text.
     * @param level The heading level (1–5).
     * @param pos Source offset.
     */
    private header(text: string, level: number, pos: number): void {
        if (text.trim() === '') {
            return;
        }
        const hid = sectionID(text, this.headers);
        if (level >= this.config.topTocLevel && level <= this.config.maxTocLevel) {
            this.toc.push({ hid, title: text, level: level - this.config.topTocLevel + 1 });
        }
        this.doc += `\n<h${level} id="${hid}"${this.posAttr(pos)}>${escapeHtml(text)}</h${level}>\n`;
    }

    /** Ends a footnote: stores its content and outputs the reference. */
    private footnoteClose(): void {
        const id = ++this.fnid;
        const footnote = this.doc;
        this.doc = this.store;
        this.store = '';
        let existing: number | undefined;
        for (const [key, value] of this.footnotes) {
            if (value === footnote) {
                existing = key;
                break;
            }
        }
        this.footnotes.set(id, existing === undefined ? footnote : `@@FNT${existing}`);
        this.doc += `<sup><a href="#fn__${id}" id="fnt__${id}" class="fn_top">${id})</a></sup>`;
    }

    /** Appends the footnotes and the table of contents, and removes empty paragraphs. */
    private documentEnd(): void {
        if (this.footnotes.size) {
            this.doc += '<div class="footnotes">\n';
            for (const [id, footnote] of this.footnotes) {
                if (footnote.startsWith('@@FNT')) {
                    continue;
                }
                this.doc += `<div class="fn"><sup><a href="#fnt__${id}" id="fn__${id}" class="fn_bot">${id})</a></sup> \n`;
                for (const [ref, value] of this.footnotes) {
                    if (value === `@@FNT${id}`) {
                        this.doc += `, <sup><a href="#fnt__${ref}" id="fn__${ref}" class="fn_bot">${ref})</a></sup> \n`;
                    }
                }
                this.doc += `<div class="content">${footnote}</div></div>\n`;
            }
            this.doc += '</div>\n';
        }
        if (this.options.toc && this.showToc && this.toc.length >= this.config.tocMinHeads && this.config.tocMinHeads) {
            this.doc = this.tocHtml() + this.doc;
        }
        this.doc = this.doc.replace(/<p>\s*<\/p>/g, '');
    }

    /**
     * Builds the table of contents like DokuWiki's `html_TOC()`.
     *
     * @returns The TOC HTML.
     */
    private tocHtml(): string {
        let html = '';
        let level = this.toc[0].level;
        let open = 0;
        for (const item of this.toc) {
            if (item.level > level) {
                for (let i = 0; i < item.level - level; i++) {
                    if (i) {
                        html += '<li class="clear">';
                    }
                    html += '\n<ul class="toc">\n';
                    open++;
                }
                level = item.level;
            } else if (item.level < level) {
                html += '</li>\n';
                while (level > item.level && open > 0) {
                    html += '</ul>\n</li>\n';
                    level--;
                    open--;
                }
            } else if (html !== '') {
                html += '</li>\n';
            }
            html += `<li class="level${item.level}"><div class="li"><a href="#${item.hid}">${escapeHtml(item.title)}</a></div>`;
        }
        html += '</li>\n';
        while (open-- > 0) {
            html += '</ul></li>\n';
        }
        html = `\n<ul class="toc">\n${html}</ul>\n`;
        return (
            `<div id="dw__toc" class="dw__toc">\n<h3 class="toggle">${escapeHtml(this.labels.toc)}</h3>\n` +
            `<div>\n${html}</div>\n</div>\n`
        );
    }

    /**
     * Renders a code or file block, like DokuWiki's `_highlight()`.
     *
     * @param type `code` or `file`.
     * @param text The block content.
     * @param language The language, or `null`.
     * @param filename The download file name, or `null`.
     * @param pos Source offset.
     */
    private highlight(type: string, text: string, language: string | null, filename: string | null, pos: number): void {
        const lang = (language ?? '').replace(/[^a-zA-Z0-9\-_]/g, '');
        if (filename) {
            const [ext] = mimetype(filename);
            const cls = `mediafile mf_${ext.replace(/[^_\-a-z0-9]+/gi, '_')}`;
            this.doc += `<dl class="${type}"${this.posAttr(pos)}>\n`;
            this.doc += `<dt><a href="#" title="${escapeHtml(this.labels.download)}" class="${cls}">${escapeHtml(filename)}</a></dt>\n<dd>`;
        }
        if (text.startsWith('\n')) {
            text = text.slice(1);
        }
        if (text.endsWith('\n')) {
            text = text.slice(0, -1);
        }
        const posAttr = filename ? '' : this.posAttr(pos);
        if (lang === '') {
            this.doc += `<pre class="${type}"${posAttr}>${escapeHtml(text)}</pre>\n`;
        } else {
            const cls = type === 'code' ? 'code' : `code ${type}`;
            const html = this.options.highlight?.(text, lang) ?? escapeHtml(text);
            this.doc += `<pre class="${cls} ${lang}"${posAttr}>${html}</pre>\n`;
        }
        if (filename) {
            this.doc += '</dd></dl>\n';
        }
    }

    /**
     * Renders an acronym with its explanation.
     *
     * @param acronym The acronym.
     */
    private acronym(acronym: string): void {
        const title = this.config.acronyms[acronym];
        this.doc +=
            title !== undefined
                ? `<abbr title="${escapeHtml(title)}">${escapeHtml(acronym)}</abbr>`
                : escapeHtml(acronym);
    }

    /**
     * Renders a smiley image.
     *
     * @param smiley The smiley text.
     */
    private smiley(smiley: string): void {
        const file = this.config.smileys[smiley];
        if (file === undefined) {
            this.doc += escapeHtml(smiley);
            return;
        }
        const src = this.options.smileyUrl?.(file) ?? `lib/images/smileys/${file}`;
        this.doc += `<img src="${escapeHtml(src)}" class="icon smiley" alt="${escapeHtml(smiley)}" />`;
    }

    /**
     * Renders a placeholder for syntax that needs a DokuWiki plugin.
     *
     * @param source The original markup.
     */
    private placeholder(source: string): void {
        this.doc += `<span class="dokuwiki-placeholder" title="${escapeHtml(this.labels.pluginSyntax)}">${escapeHtml(source)}</span>`;
    }

    /**
     * Returns the link text: the image, the given title, or the default.
     *
     * @param title The title from the markup (text or parsed media), or `null`.
     * @param fallback The text to use without title.
     * @returns The escaped link content and whether it is an image.
     */
    private linkTitle(title: string | MediaParams | null, fallback: string): { name: string; isImage: boolean } {
        if (title !== null && typeof title === 'object') {
            const src = title.src.split('#')[0];
            const resolved = title.type === 'internalmedia' ? resolveMediaId(src, this.pageId) : src;
            return {
                name: this.media(resolved, title.type === 'internalmedia', title.title, title.align, title.width, title.height, true),
                isImage: true,
            };
        }
        if (title === null || title.trim() === '') {
            return { name: escapeHtml(fallback), isImage: false };
        }
        return { name: escapeHtml(title), isImage: false };
    }

    /**
     * Builds an anchor element, like DokuWiki's `_formatLink()`.
     *
     * @param link The link description.
     * @returns The anchor HTML.
     */
    private formatLink(link: LinkSpec): string {
        let url = link.url;
        if (!url.startsWith('mailto:')) {
            url = url.replace(/&/g, '&amp;').replace(/&amp;amp;/g, '&amp;');
        }
        url = url.replace(/>/g, '%3E').replace(/</g, '%3C').replace(/"/g, '%22');
        const title = link.title.replace(/&amp;amp;/g, '&amp;').replace(/>/g, '&gt;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        let html = `<a href="${url}"`;
        if (link.class) {
            html += ` class="${link.class}"`;
        }
        if (title) {
            html += ` title="${title}"`;
        }
        if (link.rel?.trim()) {
            html += ` rel="${link.rel.trim()}"`;
        }
        if (link.more) {
            html += ` ${link.more}`;
        }
        return `${html}>${link.name}</a>`;
    }

    /**
     * Returns the default link text of a page link, like DokuWiki's `_simpleTitle()`.
     *
     * @param id The link target as written.
     * @returns The page name, or the section for links with a hash.
     */
    private simpleTitle(id: string): string {
        const name = id.replace(/^~+/, '');
        const hashPos = name.indexOf('#');
        if (hashPos >= 0 && name.slice(hashPos + 1) !== '') {
            return name.slice(hashPos + 1);
        }
        return noNSorNS((hashPos >= 0 ? name.slice(0, hashPos) : name).replace(/;/g, ':'), this.config.startPage);
    }

    /**
     * Renders a link to a section of the current page.
     *
     * @param hash The section name.
     * @param name The link title.
     */
    private locallink(hash: string, name: string | MediaParams | null): void {
        const { name: text } = this.linkTitle(name, hash);
        const anchor = sectionID(hash, null);
        this.doc += `<a href="#${anchor}" title="${escapeHtml(this.pageId)} ↵" class="wikilink1">${text}</a>`;
    }

    /**
     * Renders a link to a wiki page.
     *
     * @param target The link target as written (page ID, optional `?params` and `#section`).
     * @param name The link title.
     */
    private internallink(target: string, name: string | MediaParams | null): void {
        let id = target;
        let params = '';
        const q = id.indexOf('?');
        if (q >= 0) {
            params = id.slice(q + 1);
            id = id.slice(0, q);
        }
        if (id === '') {
            id = this.pageId;
        }
        const fallback = this.simpleTitle(id);
        const pageExists = this.options.pageExists ?? (() => true);
        id = resolvePageId(id, this.pageId, this.config.startPage, pageExists);
        const hashPos = id.indexOf('#');
        const hash = hashPos >= 0 ? id.slice(hashPos + 1) : '';
        id = hashPos >= 0 ? id.slice(0, hashPos) : id;
        const exists = pageExists(id);
        const { name: text, isImage } = this.linkTitle(name, fallback);
        const link: LinkSpec = {
            url: (this.options.pageUrl?.(id, params) ?? `doku.php?id=${id}${params ? `&${params}` : ''}`) +
                (hash ? `#${sectionID(hash, null)}` : ''),
            name: text,
            title: id,
            class: isImage ? 'media' : exists ? 'wikilink1' : 'wikilink2',
            rel: !isImage && !exists ? 'nofollow' : '',
            more: `data-wiki-id="${id}"${hash ? ` data-wiki-section="${escapeHtml(sectionID(hash, null))}"` : ''}`,
        };
        this.doc += this.formatLink(link);
    }

    /**
     * Renders a link to an external URL.
     *
     * @param url The URL.
     * @param name The link title.
     */
    private externallink(url: string, name: string | MediaParams | null): void {
        const { name: text, isImage } = this.linkTitle(name, url);
        const scheme = url.split('://')[0].toLowerCase();
        if (!this.config.schemes.includes(scheme)) {
            this.doc += text;
            return;
        }
        this.doc += this.formatLink({
            url,
            name: text,
            title: escapeHtml(url),
            class: isImage ? 'media' : 'urlextern',
            rel: ' ugc nofollow',
        });
    }

    /**
     * Resolves an interwiki reference to a URL, like DokuWiki's `_resolveInterWiki()`.
     *
     * @param shortcut The interwiki shortcut.
     * @param reference The part after `>`.
     * @returns The URL (`''` for unknown shortcuts), the effective shortcut, and
     *     for wiki-internal shortcuts whether the page exists.
     */
    private resolveInterWiki(shortcut: string, reference: string): { url: string; shortcut: string; exists: boolean | null } {
        let url = this.config.interwiki[shortcut];
        let exists: boolean | null = null;
        if (url === undefined) {
            if (this.config.interwiki.default !== undefined) {
                shortcut = 'default';
                url = this.config.interwiki.default;
            } else {
                return { url: '', shortcut: '', exists };
            }
        }
        let hash = '';
        const hashPos = reference.lastIndexOf('#');
        if (hashPos >= 0) {
            hash = reference.slice(hashPos + 1);
            reference = reference.slice(0, hashPos);
        }
        if (/\{(URL|NAME|SCHEME|HOST|PORT|PATH|QUERY)\}/.test(url)) {
            url = url.replace(/\{URL\}/g, rawurlencode(reference));
            url = url.replace(
                /\{NAME\}/g,
                url.startsWith(':') ? reference : reference.replace(/[[\\\]^`{|}#%]/g, (c) => rawurlencode(c)),
            );
            let parsed: URL | null = null;
            try {
                parsed = new URL(reference);
            } catch {
                parsed = null;
            }
            url = url
                .replace(/\{SCHEME\}/g, parsed ? parsed.protocol.replace(/:$/, '') : '')
                .replace(/\{HOST\}/g, parsed ? parsed.hostname : '')
                .replace(/\{PORT\}/g, parsed?.port || '80')
                .replace(/\{PATH\}/g, parsed ? parsed.pathname : '')
                .replace(/\{QUERY\}/g, parsed ? parsed.search.replace(/^\?/, '') : '');
        } else if (url !== '') {
            url += rawurlencode(reference);
        }
        if (url.startsWith(':')) {
            const q = url.indexOf('?');
            const pageId = cleanID(q >= 0 ? url.slice(0, q) : url);
            const params = q >= 0 ? url.slice(q + 1) : '';
            url = this.options.pageUrl?.(pageId, params) ?? `doku.php?id=${pageId}${params ? `&${params}` : ''}`;
            exists = (this.options.pageExists ?? (() => true))(pageId);
        }
        if (hash) {
            url += `#${rawurlencode(hash)}`;
        }
        return { url, shortcut, exists };
    }

    /**
     * Renders an interwiki link such as `[[wp>DokuWiki]]`.
     *
     * @param name The link title.
     * @param wikiName The interwiki shortcut.
     * @param wikiUri The reference after `>`.
     */
    private interwikilink(name: string | MediaParams | null, wikiName: string, wikiUri: string): void {
        const { name: text, isImage } = this.linkTitle(name, wikiUri);
        const { url, shortcut, exists } = this.resolveInterWiki(wikiName, wikiUri);
        if (url === '') {
            this.doc += text;
            return;
        }
        let cls = isImage ? 'media' : `interwiki iw_${shortcut.replace(/[^_\-a-z0-9]+/gi, '_')}`;
        let rel = '';
        if (exists !== null && !isImage) {
            cls += exists ? ' wikilink1' : ' wikilink2';
            rel = exists ? '' : ' nofollow';
        }
        this.doc += this.formatLink({ url, name: text, title: escapeHtml(url), class: cls, rel });
    }

    /**
     * Renders a link to a Windows share.
     *
     * @param url The share path `\\server\share`.
     * @param name The link title.
     */
    private windowssharelink(url: string, name: string | MediaParams | null): void {
        const { name: text, isImage } = this.linkTitle(name, url);
        this.doc += this.formatLink({
            url: `file:///${url.replace(/\\/g, '/')}`,
            name: text,
            title: escapeHtml(url),
            class: isImage ? 'media' : 'windows',
        });
    }

    /**
     * Renders an e-mail link, obfuscated like DokuWiki's default `mailguard = hex`.
     *
     * @param address The e-mail address.
     * @param name The link title.
     */
    private emaillink(address: string, name: string | MediaParams | null): void {
        const { name: text, isImage } = this.linkTitle(name, '');
        const q = address.indexOf('?');
        const addr = q >= 0 ? address.slice(0, q) : address;
        const query = q >= 0 ? `?${escapeHtml(address.slice(q + 1))}` : '';
        const display = entityEncode(addr) + query;
        this.doc += this.formatLink({
            url: `mailto:${display}`,
            name: text || display,
            title: display,
            class: isImage ? 'media' : 'mail',
        });
    }

    /**
     * Renders an internal media reference, like DokuWiki's `internalmedia()`.
     *
     * @param args The media call arguments.
     */
    private internalmedia([src, title, align, width, height, , linking]: MediaArgs): void {
        let hash = '';
        if (src.includes('#')) {
            [src, hash] = [src.slice(0, src.indexOf('#')), src.slice(src.indexOf('#') + 1)];
        }
        src = resolveMediaId(src, this.pageId);
        const exists = (this.options.mediaExists ?? (() => true))(src);
        const render = linking !== 'linkonly';
        const link: LinkSpec = {
            url: '',
            class: 'media',
            title: escapeHtml(src),
            name: this.media(src, true, title, align, width, height, render),
            more: `data-media-id="${escapeHtml(src)}"`,
        };
        const [ext, mime] = mimetype(src);
        let noLink = false;
        const url = this.mediaUrl(src, null, null);
        if (mime.startsWith('image') && render) {
            link.url = url;
        } else if (/^(audio|video)\//.test(mime) && render) {
            noLink = true;
        } else {
            link.class += ` mediafile mf_${ext.replace(/[^_\-a-z0-9]+/gi, '_')}`;
            link.url = url;
        }
        if (hash) {
            link.url += `#${hash}`;
        }
        if (!exists) {
            link.class += ' wikilink2';
        }
        this.doc += linking === 'nolink' || noLink ? link.name : this.formatLink(link);
    }

    /**
     * Renders an external media reference (URL or interwiki), like DokuWiki's
     * `externalmedia()`. Unknown interwiki shortcuts, which usually belong to
     * plugin syntax such as `{{tag>…}}`, become placeholders.
     *
     * @param args The media call arguments.
     */
    private externalmedia([src, title, align, width, height, , linking]: MediaArgs): void {
        if (/^[a-zA-Z0-9.]+>/.test(src)) {
            const gt = src.indexOf('>');
            const shortcut = src.slice(0, gt);
            const reference = src.slice(gt + 1);
            if (this.config.interwiki[shortcut] === undefined && this.config.interwiki.default === undefined) {
                this.placeholder(`{{${src}${title !== null ? `|${title}` : ''}}}`);
                return;
            }
            src = this.resolveInterWiki(shortcut, reference).url;
            if (src === '' && !title) {
                title = reference;
            }
        }
        const hashPos = src.indexOf('#');
        const hash = hashPos >= 0 ? src.slice(hashPos + 1) : '';
        src = hashPos >= 0 ? src.slice(0, hashPos) : src;
        let noLink = src === '';
        const render = linking !== 'linkonly';
        const link: LinkSpec = {
            url: src,
            class: 'media',
            title: escapeHtml(src),
            name: this.media(src, false, title, align, width, height, render),
        };
        const [ext, mime] = mimetype(src);
        if (mime.startsWith('image') && render) {
            // linked image
        } else if (/^(audio|video)\//.test(mime) && render) {
            noLink = true;
        } else {
            link.class += ` mediafile mf_${ext.replace(/[^_\-a-z0-9]+/gi, '_')}`;
        }
        if (hash) {
            link.url += `#${hash}`;
        }
        this.doc += linking === 'nolink' || noLink ? link.name : this.formatLink(link);
    }

    /**
     * Returns the URL of an internal media file.
     *
     * @param id The media ID.
     * @param width Requested width, or `null`.
     * @param height Requested height, or `null`.
     * @returns The URL.
     */
    private mediaUrl(id: string, width: string | null, height: string | null): string {
        return this.options.mediaUrl?.(id, { width, height }) ?? `lib/exe/fetch.php?media=${id}`;
    }

    /**
     * Renders the media element itself (image, video, audio or name), like
     * DokuWiki's `_media()`.
     *
     * @param src Media ID or URL.
     * @param internal Whether `src` is a media ID.
     * @param title The title, or `null`.
     * @param align `left`, `right`, `center` or `null`.
     * @param width Width in pixels, or `null`.
     * @param height Height in pixels, or `null`.
     * @param render Whether to embed the media or only return its name.
     * @returns The HTML.
     */
    private media(
        src: string,
        internal: boolean,
        title: string | null,
        align: string | null,
        width: string | null,
        height: string | null,
        render: boolean,
    ): string {
        const [, mime] = mimetype(src);
        const basename = escapeHtml(noNS(src).split('/').pop() ?? src);
        const url = internal ? this.mediaUrl(src, width, height) : src;
        const alignClass = align ?? '';
        if (mime.startsWith('image')) {
            const escapedTitle = title !== null ? escapeHtml(title) : null;
            if (!render) {
                return escapedTitle || basename;
            }
            let html = `<img src="${escapeHtml(url)}" class="media${alignClass}" loading="lazy"`;
            html += escapedTitle ? ` title="${escapedTitle}" alt="${escapedTitle}"` : ' alt=""';
            if (width !== null) {
                html += ` width="${escapeHtml(width)}"`;
            }
            if (height !== null) {
                html += ` height="${escapeHtml(height)}"`;
            }
            return `${html} />`;
        }
        if (/^(audio|video)\//.test(mime)) {
            if (!render) {
                return escapeHtml(title || basename);
            }
            const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
            if (mime.startsWith('video')) {
                return (
                    `<video class="media${alignClass}"${titleAttr} width="${parseInt(width ?? '', 10) || 320}" ` +
                    `height="${parseInt(height ?? '', 10) || 240}" controls="controls">\n` +
                    `<source src="${escapeHtml(url)}" type="${mime}" />\n</video>\n`
                );
            }
            return `<audio class="media${alignClass}"${titleAttr} controls="controls">\n<source src="${escapeHtml(url)}" type="${mime}" />\n</audio>\n`;
        }
        return title ? escapeHtml(title) : basename;
    }

    /**
     * Opens a table cell.
     *
     * @param tag `th` or `td`.
     * @param colspan Number of spanned columns.
     * @param align `left`, `right`, `center` or `null`.
     * @param rowspan Number of spanned rows.
     */
    private tableCellOpen(tag: string, colspan: number, align: string | null, rowspan: number): void {
        let html = `<${tag} class="col${this.cellCounter++}${align ? ` ${align}align` : ''}"`;
        if (colspan > 1) {
            this.cellCounter += colspan - 1;
            html += ` colspan="${colspan}"`;
        }
        if (rowspan > 1) {
            html += ` rowspan="${rowspan}"`;
        }
        this.doc += `${html}>`;
    }
}

/** Arguments of the `internalmedia` and `externalmedia` calls. */
type MediaArgs = [
    src: string,
    title: string | null,
    align: string | null,
    width: string | null,
    height: string | null,
    cache: string,
    linking: string,
];

/**
 * Renders calls to XHTML.
 *
 * @param calls The calls produced by {@link parse}.
 * @param options Rendering options and callbacks.
 * @returns The HTML fragment.
 */
export function renderXhtml(calls: Call[], options: RenderOptions = {}): string {
    return new XhtmlRenderer(options).render(calls);
}
