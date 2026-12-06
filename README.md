# DokuWiki Language & Preview for VS Code

Syntax highlighting and a live preview for [DokuWiki](https://www.dokuwiki.org) markup.

> **Status: preview.** The extension is young; please report problems and
> rendering differences from DokuWiki in the
> [issue tracker](https://github.com/open-tools/vscode-dokuwiki/issues).

## Features

- Syntax highlighting for DokuWiki markup.
- Live preview next to the editor that updates while you type
  (`Ctrl+K V`, or the preview button in the editor title bar):
  - the complete core syntax, rendered like DokuWiki itself: formatting,
    lists, tables, links, media, code blocks with highlighting, quotes,
    footnotes, table of contents, smileys, typography and acronyms;
  - scroll sync between editor and preview in both directions, and
    double-click in the preview to jump to the source line;
  - links open the linked page (missing pages open as new files), images
    and other media load from the wiki's `media` folder;
  - plugin syntax such as `<WRAP>…</WRAP>`, `{{tag>…}}` or `~~DISCUSSION~~`
    is shown as a marked placeholder.
- Outline, breadcrumbs and folding by headings; folding of code blocks,
  tables, lists and quotes.
- Ctrl+click on page links, section links and media references.
- Completion of page IDs after `[[`, media IDs after `{{` and section
  anchors after `#`.
- Uses the wiki's own configuration: language (quotation marks), interwiki
  shortcuts, acronyms, entities, smileys, URL schemes and TOC settings are
  read from its `conf` folder. PHP is never executed.
- Optional exact rendering by a DokuWiki server, including all plugins
  installed there (see below).
- Works in desktop VS Code, remote setups (WSL, SSH, containers) and
  vscode.dev (the server renderer needs desktop VS Code).

## Which files are treated as DokuWiki pages

- `*.txt` files below a `data/pages/` folder (the standard DokuWiki layout)
- files with the extensions `.dokuwiki` and `.dw`
- files matching the glob patterns of the setting `dokuwiki.filePatterns`
- any other file after choosing **Change Language Mode → DokuWiki**

The wiki is found from the file's location: the nearest folder named `pages`
is the page root (or the folder set in `dokuwiki.wiki.pagesRoot`), media are
expected in the sibling folder `media`, and the configuration in the `conf`
folder of the installation (`<root>/conf` next to `<root>/data/pages`).

## Rendering by a DokuWiki server

The built-in renderer covers DokuWiki's core syntax. For exact output,
including the syntax plugins of your wiki, the preview can let the wiki
render the page:

1. Install the DokuWiki plugin
   [renderapi](https://github.com/open-tools/dokuwiki-plugin-renderapi) and
   enable the remote API (`remote` and `remoteuser` settings).
2. Create an API token in your DokuWiki user profile.
3. Set `dokuwiki.server.url` to the wiki's base URL and run
   **DokuWiki: Set Server Token**. The token is kept in VS Code's secret
   storage.

The status bar shows which renderer the preview uses; click it to switch.
In the default `auto` mode the built-in renderer takes over when the server
cannot be reached. The page text is sent to the configured server only, and
its output is sanitised before display.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `dokuwiki.preview.renderer` | `auto` | `auto`, `builtin` or `server`. |
| `dokuwiki.preview.debounceMs` | `200` | Delay after the last change before the preview is updated. |
| `dokuwiki.preview.showToc` | `true` | Show a table of contents in the preview. |
| `dokuwiki.preview.scrollPreviewWithEditor` | `true` | Scroll the preview when the editor scrolls. |
| `dokuwiki.preview.scrollEditorWithPreview` | `true` | Scroll the editor when the preview scrolls. |
| `dokuwiki.preview.doubleClickToSwitchToEditor` | `true` | Double-click in the preview jumps to the source line. |
| `dokuwiki.preview.styles` | `[]` | Extra style sheets: `https://` URLs or paths relative to the workspace folder. |
| `dokuwiki.wiki.pagesRoot` | `""` | The wiki's `pages` folder, if it is not called `pages`. |
| `dokuwiki.wiki.readConfiguration` | `true` | Read the wiki's `conf` folder. |
| `dokuwiki.filePatterns` | `[]` | More glob patterns of files to open as DokuWiki pages. |
| `dokuwiki.server.url` | `""` | Base URL of the DokuWiki server for the server renderer. |
| `dokuwiki.server.useServerStyles` | `false` | Load the wiki's style sheet into the preview. |

In untrusted workspaces the `conf` folder is not read, and the workspace
values of `dokuwiki.wiki.pagesRoot`, `dokuwiki.preview.styles` and
`dokuwiki.server.url` are ignored.

## Development

```sh
npm install
npm run build        # bundle extension (desktop + web) and webview script
npm test             # unit and golden tests (vitest)
npm run test:integration   # tests in a real VS Code instance
npm run package      # build a .vsix
```

Press F5 in VS Code to start an Extension Development Host with the
`test/fixtures` workspace. "Run Web Extension" starts it as a web extension.

The golden tests compare the parser with the output of a real DokuWiki:
`test/golden/render.sh --all` regenerates the expected HTML with the official
DokuWiki Docker image. The server renderer tests run only when
`DOKUWIKI_TEST_URL` and `DOKUWIKI_TEST_TOKEN` point to a wiki with the
renderapi plugin.

Code layout:

- `src/parser/`: DokuWiki parser and XHTML renderer, without any VS Code
  dependency
- `src/extension/`: extension host code (commands, preview panels, renderers)
- `src/webview/`: script running inside the preview
- `syntaxes/`: TextMate grammar

## License

GPL-2.0-or-later, see [LICENSE](LICENSE). The parser follows the design of
DokuWiki's parser (© Andreas Gohr and the DokuWiki contributors, GPL-2.0).
The extension icon contains the DokuWiki logo by Esther Brunner (GPL, see
[dokuwiki.org/logo](https://www.dokuwiki.org/logo)); the bundled smileys
come from DokuWiki as well. This extension is not affiliated with the
DokuWiki project.
