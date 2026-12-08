# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`@jon49/web` is the page side of ../soccer and ../weight, apps whose pages render in the browser from IndexedDB. It's a package (`lib/`) shipped as TypeScript/JavaScript source; there is no bundler. The `exports` map in `package.json` exposes each module as a `*.js` specifier that resolves to its source in `lib/`; adding a public module means adding both the file and an `exports` entry. The worker side and the build are in ../jon49-sw (`@jon49/sw`).

## Commands

- `npm run check` (`tsc`) — type-checks `lib/` and emits declarations only (`emitDeclarationOnly`, `outDir: ./dist`). `dist/` and `node_modules/` are gitignored. `tsconfig.json` enforces strictness (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `noFallthroughCasesInSwitch`); there is no lint.
- There are no tests here: the apps' e2e tests (`npm run e2e` in ../soccer and ../weight) cover these modules.

## Architecture (`lib/app/`, `lib/auth-page.js`, `lib/compact-html.js`)

An app's pages render in the page from IndexedDB; its service worker (`@jon49/sw/app-worker.js`) only caches files and serves the shell. The page syncs and calls the server itself. The modules export functions (some also wire up document listeners when imported).

- `router.ts` — `start({ routes, title, header, beforeRender })` takes over links, back/forward and draws the page the address names into `<main id=main data-root>` (and `<header id=header>`); `navigate(href)`, `refresh()`. A page module exports `default { render({ query, url }) => { title, main }, actions, refresh? }` (`page.ts`). `refresh()` is queued after the current action, so an action must not await it.
- `action.ts` — the `_click` / `_change` / `_input` / `_submit` / `_load` dispatcher. Names resolve on the element's `app`, then the nearest `[data-root]`'s (the page's actions), then `globalActions` (`window.app`). Actions run one at a time in order; `immediate(fn)` ones run as the event fires (e.g. `confirm`). Returned/rejected strings are toasted; `app:done` fires after each. `_load` runs once per element (the attribute is removed); a returned `{ disconnectedCallback }` runs when it leaves the page.
- `dom.ts` — no diffing: `replace(...views)` by top-level id, `append`/`prepend`/`before`/`after`, `fill`, `remove`, `toast`, `text` (joins html-template-tag-stream output).
- `auth.ts` — the login tokens in idb-keyval's store (`auth_token`, `refresh_token`, `csrf_token`, `loggedIn`; `auth-page.js` writes them) and `authFetch`, which refreshes the token once on a 401 (a network error is status 0, `OFFLINE_STATUS`).
- `sync-queue.ts` — `afterSync(f)`: the app's sync and its other calls to the server run one at a time, so a sync can't run over another, or write its data back after the device was cleared.
- `update.ts` — `registerServiceWorker(dev)` (module `/web/sw.ts` in dev, classic `/web/sw.js` in a build) and the "update your app" link in `#swMessage`.
- `auto-sync.ts` — `startAutoSync({ sync, skip, changed })`: once per session, and debounced after each `db:changed`.
- `auth-page.js` — the script of an app's login/register/password pages (plain HTML outside the worker): posts the forms as JSON to ImageBase, keeps the tokens in idb-keyval's store, `/login?logout`.
- `compact-html.js` — not page code: the apps' Vite plugin (first in `plugins`) that takes the whitespace out from between the tags of every `` html`...` `` template in their `src/`, the way JSX does (from ../timer's html-tag-timer). It parses each file by its extension (a `.ts` file read as TSX takes `<T>x` for a tag). `compact-html-print.js` prints what a file becomes. It's the one module that runs in Node, and the reason `typescript` is a dependency.

These modules import each other with `.js` extensions (the apps' `tsc` and Vite map them to `.ts`).

## Conventions

- Style is terse: short variable aliases, `let` over `const`, no semicolons in the `.ts` files.
- The `_click` / `_change` / `_submit` / `_load` attributes and the `data-*` names the apps' markup uses are a contract with both apps.
