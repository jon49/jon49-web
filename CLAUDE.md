# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`@jon49/web` is a published npm package (`lib/`) of small, standalone browser modules for building MVC-style web apps backed by service workers. It ships TypeScript/JavaScript source directly — there is no bundler. Each module in `lib/` is a self-contained side-effecting script that registers global behavior on `window`/`document` when imported into a page.

The `exports` map in `package.json` exposes each module as a `*.js` specifier that resolves to its `*.ts`/`*.js` source in `lib/`. Adding a new public module means adding both the file and an `exports` entry.

## Commands

- **Type-check / emit declarations:** `npx tsc` — config emits declarations only (`emitDeclarationOnly`, `outDir: ./dist`). No JS is bundled or transpiled for shipping; `dist/` and `node_modules/` are gitignored.
- **Tests:** `npm test` — `node:test` over jsdom, no test framework. Node runs the `.ts` sources directly via `--experimental-strip-types`, so it needs Node >= 22.6 and every construct in `lib/` must stay erasable (no enums, namespaces, or parameter properties). `npm run check` type-checks `lib/` for shipping and then `lib/` + `test/` together via `tsconfig.test.json`; `test/` is outside the published `files` list and outside the base config's `include`.
  - `test/setup.ts` installs a jsdom `window`/`document` on `globalThis` **before** any lib module is imported — these modules read the DOM at import time, so test files must import it first. It also copies `Event`/`CustomEvent`/`Node` etc. unconditionally, since Node's own globals of those names are not interchangeable with jsdom's.
  - `responseFrame()` builds an `<iframe>` with stubbed `contentDocument`/`contentWindow` pointing at a *second* JSDOM instance. The second instance is the point: it is a separate realm, so its nodes fail `instanceof Node` in the main page exactly as a real iframe's do. Navigating a real iframe also works but re-enters, because htmz removes and re-appends the frame, which makes jsdom re-fetch `src`.
- **Lint:** none configured. `tsconfig.json` enforces strictness (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `noFallthroughCasesInSwitch`), so `npx tsc` is the closest thing to a lint pass.

Target is `es2024` with `webworker` + `DOM` libs — code may run in either a window or a service worker context.

## Architecture

There are two generations of modules here. `lib/app/` (below, "Apps that render in the browser") is what ../soccer and ../weight use now; the rest is the older server-driven (service-worker-rendered) system, which other apps may still import, so keep it working.

### Apps that render in the browser (`lib/app/`)

An app's pages render in the page from IndexedDB; its service worker (`@jon49/sw/app-worker.js`) only caches files, serves the shell and syncs. Unlike the older modules these export functions (they still wire up document listeners when imported).

- `router.ts` — `start({ routes, title, header, beforeRender })` takes over links, back/forward and draws the page the address names into `<main id=main data-root>` (and `<header id=header>`); `navigate(href)`, `refresh()`. A page module exports `default { render({ query, url }) => { title, main }, actions, refresh? }` (`page.ts`). `refresh()` is queued after the current action, so an action must not await it.
- `action.ts` — the `_click` / `_change` / `_input` / `_submit` / `_load` dispatcher. Names resolve on the element's `app`, then the nearest `[data-root]`'s (the page's actions), then `globalActions` (`window.app`). Actions run one at a time in order; `immediate(fn)` ones run as the event fires (e.g. `confirm`). Returned/rejected strings are toasted; `app:done` fires after each. `_load` runs once per element (the attribute is removed); a returned `{ disconnectedCallback }` runs when it leaves the page.
- `dom.ts` — no diffing: `replace(...views)` by top-level id, `append`/`prepend`/`before`/`after`, `fill`, `remove`, `toast`, `text` (joins html-template-tag-stream output).
- `worker.ts` — `call(op, ...args)` to the service worker over a MessageChannel, typed per app with `Call<Ops>`; `authFetch` through the worker's built-in "fetch".
- `update.ts` — `registerServiceWorker(dev)` (module `/web/sw.ts` in dev, classic `/web/sw.js` in a build) and the "update your app" link in `#sw-message`.
- `auto-sync.ts` — `startAutoSync({ sync, skip, changed })`: once per session, and debounced after each `db:changed`.
- `auth-page.js` — the script of an app's login/register/password pages (plain HTML outside the worker): posts the forms as JSON to ImageBase, keeps the tokens in idb-keyval's store, `/login?logout`.

These modules import each other with `.js` extensions (the apps' `tsc` maps them to `.ts`), so `node --experimental-strip-types` can't load them directly; the tests in `test/` cover the older modules.

### The server-driven modules

These modules form a lightweight, server-driven UI system. The two pillars are the **action dispatcher** and the **htmz iframe swap mechanism**, tied together by the `hz:completed` event.

### Action dispatcher (`_action.ts` + `app-actions.ts`)

`_action.ts` installs delegated `click`/`change`/`submit` listeners on `document`. When an event fires, it walks from the target up to find an `_<event>` attribute (e.g. `_click`, `_submit`), falling back to the element's owning `form`. The attribute value is a space-separated list of action names, each looked up on the global `window.app` registry and called as `fn(event, target, form)`.

- `_load` attributes are run once on page `load` and after every `hz:completed`, then the attribute is removed (run-once semantics).
- `app-actions.ts` declares the `window.app` type (`AppAction = (e, el, form?) => 1 | void`) and registers the built-in actions (`redirect`, `refresh`, `theme`, `reset`, `confirm`, `submit`, etc.). An action returning `1` is the convention used by handlers like `confirm` that may `preventDefault`.
- New actions are added by assigning onto `window.app`. `toast.js` and `anchor.ts` show modules extending the registry from their own files.

### htmz swap mechanism (`htmz-be.ts`, `htmz-morph.ts`)

Two interchangeable implementations of the same pattern (pick **one** per app): a hidden `<iframe name=htmz>` receives server responses. On the iframe's `load`, `window.htmz()` iterates the response's body/head children and swaps each into the main document:

- `hz-target` attribute (or the element's `id`) selects the destination via `querySelector`.
- `hz-swap` attribute names the DOM method to apply (`replaceWith` default in `htmz-be`; `before`/`prepend`/`append`/`after`/etc.). `<template>` elements have their `content` cloned before swapping.
- `htmz-morph.ts` differs by using `idiomorph` (the sole runtime dependency) for in-place diffing when no `hz-swap` is given, preserving DOM state instead of replacing. Idiomorph matches nodes by id-set intersection, so **elements that must survive a swap need a stable `id`** — that includes any `_load` component tracked by `_action.lifecycle.ts`, whose run-once and disconnect bookkeeping is keyed on node identity. An id-less element in a re-rendered list is matched positionally and morphed in place to hold different content without ever leaving the document, so no `disconnectedCallback` fires and `_load` does not re-run. The package publishes no type declarations; `lib/idiomorph.d.ts` supplies them.

After swapping, both dispatch `document` event `hz:completed` and reset the iframe to `about:blank`. `hz:completed` is the system-wide "DOM changed" signal — `_action.ts` (re-runs `_load`) and `anchor.ts` (restores scroll) both listen for it.

### Supporting modules

- `anchor.ts` — preserves scroll position across submit→swap cycles by recording an element's viewport offset on `submit` and restoring it on `hz:completed`.
- `user-messages.ts` — listens for a `user-messages` CustomEvent and clones a `#toast-template` into `#toasts`, computing a display timeout from word count. `toast.js` registers the `toast` action that removes a toast after `data-timeout`.
- `app-theme.ts` / `theme` action — toggle `data-theme` on `<html>`; the magic value `""`/`"neither"` removes the attribute.
- `login.ts` — redirects to `/web/` when the URL contains `login=success`.

## Conventions

- Modules are imperative side-effect scripts, not exported functions — importing one wires up global behavior. Keep that pattern.
- `// @ts-ignore` is used deliberately at DOM-dynamic boundaries (dynamic `window.app` indexing, `target[swap]`, CustomEvent `detail`). Match the surrounding style rather than restructuring for types.
- Behavior is driven by HTML data attributes (`data-url`, `data-theme`, `data-confirm`, `data-timeout`, `data-anchor`) and the `hz-*` / `_*` attribute families. Server templates rely on these names — treat them as a public contract.
- Style is terse: short variable aliases (`let w = window`, `let doc = document`), `let` over `const`, no semicolons in the `.ts` files.
