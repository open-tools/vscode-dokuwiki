/**
 * Script running inside the preview webview. It receives rendered HTML from
 * the extension and reports link clicks back to it.
 */

interface VsCodeApi {
    postMessage(message: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

/** Messages the extension sends to the webview. */
type ExtensionMessage = { type: 'update'; html: string };

const vscode = acquireVsCodeApi();
const content = document.getElementById('dokuwiki-content');

window.addEventListener('message', (event: MessageEvent<ExtensionMessage>) => {
    if (event.data.type === 'update' && content) {
        // The HTML comes from the extension's own renderer, which escapes all text.
        content.innerHTML = event.data.html;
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
    const href = link.getAttribute('href') ?? '';
    const pageId = link.getAttribute('data-wiki-id');
    const mediaId = link.getAttribute('data-media-id');
    if (pageId !== null) {
        vscode.postMessage({ type: 'openPage', id: pageId });
    } else if (mediaId !== null) {
        vscode.postMessage({ type: 'openMedia', id: mediaId });
    } else if (href.startsWith('#')) {
        scrollToAnchor(href.slice(1));
    } else if (href !== '') {
        vscode.postMessage({ type: 'openLink', href });
    }
});
