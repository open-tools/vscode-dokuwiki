# DokuWiki Language & Preview for VS Code

Syntax highlighting and a live preview for [DokuWiki](https://www.dokuwiki.org) markup.

> **Status: early development.** The preview currently renders headings and
> paragraphs only. Full core syntax support is in progress.

## Features

- Syntax highlighting for DokuWiki markup.
- Live preview next to the editor that updates while you type
  (`Ctrl+K V`, or the preview button in the editor title bar).
- Works in desktop VS Code, remote setups (WSL, SSH, containers) and
  vscode.dev.

## Which files are treated as DokuWiki pages

- `*.txt` files below a `data/pages/` folder (the standard DokuWiki layout)
- files with the extensions `.dokuwiki` and `.dw`
- any other file after choosing **Change Language Mode → DokuWiki**

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `dokuwiki.preview.debounceMs` | `200` | Delay after the last change before the preview is updated. |

## Development

```sh
npm install
npm run build        # bundle extension (desktop + web) and webview script
npm test             # parser unit tests (vitest)
npm run test:integration   # tests in a real VS Code instance
npm run package      # build a .vsix
```

Press F5 in VS Code to start an Extension Development Host with the
`test/fixtures` workspace. "Run Web Extension" starts it as a web extension.

Code layout:

- `src/parser/`: DokuWiki parser and XHTML renderer, without any VS Code
  dependency
- `src/extension/`: extension host code (commands, preview panels, renderers)
- `src/webview/`: script running inside the preview
- `syntaxes/`: TextMate grammar

## License

GPL-2.0-or-later, see [LICENSE](LICENSE). The parser follows the design of
DokuWiki's parser (© Andreas Gohr and the DokuWiki contributors, GPL-2.0).
This extension is not affiliated with the DokuWiki project.
