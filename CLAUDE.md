# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

A Chrome extension (Manifest V3) that replaces Chrome's cramped default bookmark manager with a full-tab viewer: a folder-tree sidebar plus a searchable bookmark list. No build system, no dependencies, no package.json — plain HTML/CSS/JS loaded directly by Chrome.

## Development commands

There is no build/lint/test tooling in this repo. To iterate:

- **Syntax-check a JS file**: `node --check bookmarks.js` (or `background.js`) — catches parse errors without needing Chrome.
- **Load/reload in Chrome**: open `chrome://extensions`, enable Developer mode, "Load unpacked" and select this directory. After editing any file, click the extension's reload button on that page to pick up changes (service worker and viewer are not hot-reloaded).
- **Open the viewer**: click the extension's toolbar icon; it opens `bookmarks.html` in a new tab via `chrome.tabs.create`.

## Architecture

Two independent pieces wired together only through `manifest.json`:

- `background.js` — the MV3 service worker. Its only job is `chrome.action.onClicked` → open `bookmarks.html` in a new tab. Has no other state or messaging with the viewer.
- `bookmarks.html` / `bookmarks.css` / `bookmarks.js` — the viewer itself, a two-pane vanilla-JS page (folder tree sidebar + list). All logic lives in `bookmarks.js`; there's no framework, no modules, no build step — it's loaded straight as a `<script src>`.

### Data flow in `bookmarks.js`

1. `chrome.bookmarks.getTree()` fetches the whole tree once on load.
2. `buildFolderTree()` recursively renders **folders only** (nodes without a `url`) into the sidebar, one `.folder-node` per folder, nesting children in `.folder-children`. Each row's click handler distinguishes clicking the expand/collapse twisty (▶) from clicking the row itself (which selects the folder) — the two are on the same element, disambiguated by `e.target`.
3. `flattenBookmarks()` separately walks the same tree once into a flat `flatBookmarks` array (`{id, title, url, path}`), used only for search.
4. Two mutually-exclusive render paths feed the same `renderList()`: selecting a folder (`selectFolder`) shows that folder's direct children (subfolders first, then bookmarks) and clears the search box — clicking a subfolder in the list goes through `openFolder`, which delegates to the matching sidebar row's click handler; typing in `#search` (`runSearch`) clears the active-folder highlight and searches across all of `flatBookmarks` by substring match on title/url. Each path is responsible for clearing the other's UI state (active folder highlight vs. search text) — when changing this interaction, keep both directions in sync.
5. Favicons are fetched via the MV3-only internal path `chrome-extension://<id>/_favicon/?pageUrl=...&size=32` (see `faviconUrl()`), which requires the `favicon` permission in `manifest.json`. This is easy to break by mistake — don't swap in a direct `chrome://favicon` URL, it won't work under MV3.

### Permissions

`manifest.json` declares only `bookmarks` (read the tree) and `favicon` (fetch favicons via the internal resource path above). Any new feature touching tabs, history, etc. needs its own permission added there.
