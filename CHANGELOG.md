# Changelog

## [0.1.2] - 2026-12-17

- The extension is no longer marked as a preview on the Marketplace.

## [0.1.1] - 2026-12-08

- Server renderer: clear messages when the wiki's remote API is turned off,
  the API token is not accepted, the setting `remoteuser` or the page's
  rights refuse the request, or the plugin renderapi is missing, instead of
  a bare HTTP status.
- The preview's notice links to the fix: the setting in the wiki's
  configuration, the profile page with the API tokens, the extension manager,
  the command "DokuWiki: Set Server Token" or the extension's settings.

## [0.1.0] - 2026-12-06

First preview release.

- DokuWiki language with syntax highlighting; desktop and web builds.
- Built-in renderer for the complete DokuWiki core syntax, ported from
  DokuWiki's parser and checked against real DokuWiki output.
- Preview: scroll sync in both directions, double-click to jump to the
  source, link and media navigation, restore after reload, custom styles.
- Placeholders for plugin syntax, including plugin tags like `<WRAP>`.
- Outline, folding, document links and completion of page IDs, media IDs
  and section anchors.
- The wiki's `conf` folder is read: language, interwiki, acronyms,
  entities, smileys, schemes and TOC settings.
- Optional server renderer using the DokuWiki plugin renderapi.
