import * as vscode from 'vscode';
import { buildWikiConfig, createConfig, WIKI_CONF_FILES, type WikiConfFile, type WikiConfig } from '../parser';
import { WikiLocation, type FileNameEncoding } from './wiki';

/** Everything the extension knows about the wiki a document belongs to. */
export interface WikiInfo {
    /** Where the page lives and how IDs map to files. */
    location: WikiLocation;
    /** The wiki configuration for parsing and rendering. */
    config: WikiConfig;
}

/** Configuration of a `conf` folder, as read once and kept until a file changes. */
interface ConfEntry {
    config: WikiConfig;
    fileNameEncoding: FileNameEncoding;
}

/** Shared stock configuration for files outside a wiki or when reading is disabled. */
const STOCK: ConfEntry = { config: createConfig(), fileNameEncoding: 'url' };

/**
 * Resolves the wiki context of documents. The configuration files of a
 * wiki's `conf` folder are read without executing PHP, only in trusted
 * workspaces, and cached until one of them changes. The same config object
 * is returned while nothing changes, so the parser cache keeps working.
 */
export class WikiContext implements vscode.Disposable {
    private readonly confCache = new Map<string, Promise<ConfEntry>>();
    private readonly watchers = new Map<string, vscode.Disposable>();
    private readonly changeEmitter = new vscode.EventEmitter<void>();
    private readonly disposables: vscode.Disposable[] = [this.changeEmitter];

    /** Fires when a wiki's configuration changed, so previews can re-render. */
    public readonly onDidChange = this.changeEmitter.event;

    public constructor() {
        this.disposables.push(
            vscode.workspace.onDidChangeConfiguration((event) => {
                if (event.affectsConfiguration('dokuwiki.wiki')) {
                    this.clear();
                }
            }),
            vscode.workspace.onDidGrantWorkspaceTrust(() => this.clear()),
        );
    }

    /**
     * Returns the wiki context of a document.
     *
     * @param uri The document's URI.
     * @returns Location and configuration.
     */
    public async get(uri: vscode.Uri): Promise<WikiInfo> {
        const settings = vscode.workspace.getConfiguration('dokuwiki.wiki', uri);
        const pagesRoot = resolveSetting(settings.get<string>('pagesRoot', ''), uri);
        const probe = WikiLocation.of(uri, { pagesRoot });
        const conf =
            probe.confRoot && settings.get<boolean>('readConfiguration', true) && vscode.workspace.isTrusted
                ? await this.readConf(probe.confRoot)
                : STOCK;
        const location =
            conf.fileNameEncoding === 'url' ? probe : WikiLocation.of(uri, { pagesRoot, fileNameEncoding: conf.fileNameEncoding });
        return { location, config: conf.config };
    }

    /**
     * Reads (or returns the cached) configuration of a `conf` folder.
     *
     * @param confRoot The wiki's `conf` folder.
     * @returns The configuration.
     */
    private readConf(confRoot: vscode.Uri): Promise<ConfEntry> {
        const key = confRoot.toString();
        let entry = this.confCache.get(key);
        if (!entry) {
            entry = loadConf(confRoot);
            this.confCache.set(key, entry);
            this.watch(confRoot, key);
        }
        return entry;
    }

    /**
     * Watches a `conf` folder and drops its cache entry on changes.
     *
     * @param confRoot The folder to watch.
     * @param key The cache key of the folder.
     */
    private watch(confRoot: vscode.Uri, key: string): void {
        if (this.watchers.has(key)) {
            return;
        }
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(confRoot, '*.{conf,php}'));
        const invalidate = (): void => {
            this.confCache.delete(key);
            this.changeEmitter.fire();
        };
        watcher.onDidChange(invalidate);
        watcher.onDidCreate(invalidate);
        watcher.onDidDelete(invalidate);
        this.watchers.set(key, watcher);
    }

    /** Drops all cached configurations and tells listeners to re-render. */
    private clear(): void {
        this.confCache.clear();
        this.changeEmitter.fire();
    }

    /** Stops all watchers. */
    public dispose(): void {
        for (const disposable of [...this.disposables, ...this.watchers.values()]) {
            disposable.dispose();
        }
        this.watchers.clear();
    }
}

/**
 * Reads the configuration files of a `conf` folder.
 *
 * @param confRoot The wiki's `conf` folder.
 * @returns The configuration; the stock one if the folder has no files.
 */
async function loadConf(confRoot: vscode.Uri): Promise<ConfEntry> {
    const decoder = new TextDecoder();
    const contents = new Map<WikiConfFile, string>();
    await Promise.all(
        WIKI_CONF_FILES.map(async (file) => {
            try {
                contents.set(file, decoder.decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(confRoot, file))));
            } catch {
                // a missing file means DokuWiki's default applies
            }
        }),
    );
    if (contents.size === 0) {
        return STOCK;
    }
    const { config, settings } = buildWikiConfig((file) => contents.get(file));
    return { config, fileNameEncoding: settings.fnencode === 'utf-8' ? 'utf-8' : 'url' };
}

/**
 * Turns a folder setting into a URI: absolute paths are used as they are,
 * relative ones are taken relative to the document's workspace folder.
 *
 * @param value The setting value.
 * @param uri The document the setting applies to.
 * @returns The folder, or `undefined` if the setting is empty.
 */
function resolveSetting(value: string, uri: vscode.Uri): vscode.Uri | undefined {
    if (value.trim() === '') {
        return undefined;
    }
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (/^([a-zA-Z]:)?[\\/]/.test(value)) {
        // keep the scheme of the workspace, so the setting also works in remote windows
        return folder ? folder.uri.with({ path: vscode.Uri.file(value).path }) : vscode.Uri.file(value);
    }
    return folder ? vscode.Uri.joinPath(folder.uri, value) : undefined;
}
