/**
 * Script running inside the preview webview. It receives rendered HTML from
 * the extension, reports link clicks back to it and keeps the scroll
 * position in sync with the source editor through the `data-line`
 * attributes of the rendered blocks.
 */

interface VsCodeApi {
    postMessage(message: unknown): void;
    setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

/** Messages the extension sends to the webview. */
type ExtensionMessage =
    | { type: 'update'; html: string; sanitize: boolean; notice: string; noticeActions: string[] }
    | { type: 'scrollToLine'; line: number };

/** Settings the extension puts into the page (see `PreviewSettings`). */
interface Settings {
    uri: string;
    scrollEditorWithPreview: boolean;
    doubleClickToSwitchToEditor: boolean;
    line?: number;
}

/** A rendered block and the source line it starts at. */
interface LineEntry {
    line: number;
    element: HTMLElement;
}

const vscode = acquireVsCodeApi();
const content = document.getElementById('dokuwiki-content');
const settings = JSON.parse(
    document.getElementById('dokuwiki-preview-settings')?.getAttribute('data-settings') ?? '{}',
) as Settings;
vscode.setState({ uri: settings.uri });

/** Line to scroll to once content has arrived. */
let pendingLine: number | undefined = settings.line;
/**
 * Source line the preview last scrolled to on the editor's behalf. Scroll
 * events that stay on this line (the programmatic scroll itself, or layout
 * shifts while images load) are not reported back, or editor and preview
 * would chase each other.
 */
let syncedLine: number | undefined;
let scrollTimer: ReturnType<typeof setTimeout> | undefined;

window.addEventListener('message', (event: MessageEvent<ExtensionMessage>) => {
    const message = event.data;
    if (message.type === 'update' && content) {
        // The built-in renderer escapes all text; server output is sanitised first.
        content.replaceChildren(
            ...noticeElements(message.notice, message.noticeActions),
            ...parseContent(message.html, message.sanitize),
        );
        if (pendingLine !== undefined) {
            scrollToLine(pendingLine);
            pendingLine = undefined;
        }
    } else if (message.type === 'scrollToLine') {
        if (content?.childElementCount) {
            scrollToLine(message.line);
        } else {
            pendingLine = message.line;
        }
    }
});

/** Elements that never belong into the preview of server output. */
const FORBIDDEN_ELEMENTS = 'script, iframe, frame, frameset, object, embed, applet, form, base, meta, link, style, template';

/**
 * Turns rendered HTML into nodes. Server output is sanitised: active
 * elements, event handler attributes and script URLs are removed. (The
 * page's Content Security Policy blocks scripts anyway; this is a second
 * line of defence.)
 *
 * @param html The rendered HTML.
 * @param sanitize Whether the HTML comes from a server.
 * @returns The nodes to show.
 */
function parseContent(html: string, sanitize: boolean): Node[] {
    const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;
    if (sanitize) {
        parsed.querySelectorAll(FORBIDDEN_ELEMENTS).forEach((element) => element.remove());
        for (const element of parsed.querySelectorAll('*')) {
            for (const attribute of [...element.attributes]) {
                const name = attribute.name.toLowerCase();
                const value = attribute.value.trim().toLowerCase();
                if (
                    name.startsWith('on') ||
                    name === 'srcdoc' ||
                    name === 'formaction' ||
                    ((name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action') &&
                        /^(javascript|vbscript|data:text\/html)/.test(value.replace(/\s+/g, '')))
                ) {
                    element.removeAttribute(attribute.name);
                }
            }
        }
    }
    return [...parsed.childNodes];
}

/**
 * Builds the notice box shown above the content, if any.
 *
 * @param notice The notice text, or `''`.
 * @param actions The labels of the links shown below the text; a click reports the link's index.
 * @returns The notice element, or nothing.
 */
function noticeElements(notice: string, actions: string[] = []): Node[] {
    if (notice === '') {
        return [];
    }
    const element = document.createElement('div');
    element.className = 'dokuwiki-notice';
    element.textContent = notice;
    if (actions.length > 0) {
        const links = document.createElement('div');
        links.className = 'dokuwiki-notice-actions';
        actions.forEach((label, index) => {
            const link = document.createElement('a');
            link.href = '#';
            link.textContent = label;
            link.setAttribute('data-notice-action', String(index));
            links.append(link);
        });
        element.append(links);
    }
    return [element];
}

/**
 * Collects the blocks with source lines in document order, leaving out
 * footnotes and the table of contents. Lines are strictly ascending: of
 * several blocks starting on the same line, the outermost one is kept.
 *
 * @returns The line entries.
 */
function lineEntries(): LineEntry[] {
    const entries: LineEntry[] = [];
    for (const element of document.querySelectorAll<HTMLElement>('[data-line]')) {
        if (element.closest('.footnotes, #dw__toc')) {
            continue;
        }
        const line = Number(element.dataset.line);
        if (entries.length === 0 || line > entries[entries.length - 1].line) {
            entries.push({ line, element });
        }
    }
    return entries;
}

/**
 * @param element A rendered element.
 * @returns Its distance from the top of the document in pixels.
 */
function topOf(element: HTMLElement): number {
    return element.getBoundingClientRect().top + window.scrollY;
}

/**
 * Scrolls the preview so that the given source line is at the top,
 * interpolating between the blocks before and after it.
 *
 * @param line The (fractional) source line.
 */
function scrollToLine(line: number): void {
    const entries = lineEntries();
    if (entries.length === 0) {
        return;
    }
    let previous = entries[0];
    let next: LineEntry | undefined;
    for (const entry of entries) {
        if (entry.line <= line) {
            previous = entry;
        } else {
            next = entry;
            break;
        }
    }
    let top = line < previous.line ? 0 : topOf(previous.element);
    if (next && line > previous.line) {
        const ratio = (line - previous.line) / (next.line - previous.line);
        top += (topOf(next.element) - top) * ratio;
    }
    window.scrollTo(0, Math.max(0, top - 4));
    // near the end the page may not scroll that far: remember the line actually shown
    syncedLine = lineAt(window.scrollY + 4) ?? line;
}

/**
 * Determines the source line shown at a vertical position of the preview.
 *
 * @param offset Distance from the top of the document in pixels.
 * @returns The (fractional) source line, or `undefined` without line information.
 */
function lineAt(offset: number): number | undefined {
    const entries = lineEntries();
    if (entries.length === 0) {
        return undefined;
    }
    let previous: LineEntry | undefined;
    for (const entry of entries) {
        const top = topOf(entry.element);
        if (top > offset) {
            if (!previous) {
                return entry.line;
            }
            const previousTop = topOf(previous.element);
            const ratio = top > previousTop ? (offset - previousTop) / (top - previousTop) : 0;
            return previous.line + (entry.line - previous.line) * ratio;
        }
        previous = entry;
    }
    return previous?.line;
}

window.addEventListener('scroll', () => {
    if (!settings.scrollEditorWithPreview) {
        return;
    }
    if (scrollTimer) {
        clearTimeout(scrollTimer);
    }
    scrollTimer = setTimeout(() => {
        const line = lineAt(window.scrollY + 4);
        if (line === undefined || (syncedLine !== undefined && Math.abs(line - syncedLine) < 1)) {
            return;
        }
        syncedLine = undefined;
        vscode.postMessage({ type: 'revealLine', line });
    }, 50);
});

document.addEventListener('dblclick', (event) => {
    if (!settings.doubleClickToSwitchToEditor) {
        return;
    }
    const line = lineAt(event.pageY);
    if (line !== undefined) {
        vscode.postMessage({ type: 'didDoubleClick', line });
    }
});

/**
 * Scrolls to the element with the given ID, if present.
 *
 * @param id The target element ID (without `#`).
 */
function scrollToAnchor(id: string): void {
    document.getElementById(decodeURIComponent(id))?.scrollIntoView();
}

document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest('a');
    if (!link) {
        return;
    }
    event.preventDefault();
    // only the notice's own links, not ones in the rendered page, which may come from the server
    const noticeAction = link.closest('.dokuwiki-notice') ? link.getAttribute('data-notice-action') : null;
    if (noticeAction !== null) {
        vscode.postMessage({ type: 'noticeAction', index: Number(noticeAction) });
        return;
    }
    const href = link.getAttribute('href') ?? '';
    const pageId = link.getAttribute('data-wiki-id');
    const mediaId = link.getAttribute('data-media-id');
    if (pageId !== null) {
        vscode.postMessage({ type: 'openPage', id: pageId, section: link.getAttribute('data-wiki-section') ?? '' });
    } else if (mediaId !== null) {
        vscode.postMessage({ type: 'openMedia', id: mediaId });
    } else if (href.startsWith('#')) {
        scrollToAnchor(href.slice(1));
    } else if (href !== '') {
        vscode.postMessage({ type: 'openLink', href });
    }
});
