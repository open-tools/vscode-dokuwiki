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

document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest('a');
    if (!link) {
        return;
    }
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#')) {
        return;
    }
    event.preventDefault();
    vscode.postMessage({ type: 'openLink', href });
});
