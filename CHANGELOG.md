# Changelog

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
