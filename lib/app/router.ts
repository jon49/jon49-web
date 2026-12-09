// The app's pages, by path. A link to one of them, back and forward, and
// `navigate()` render the page in place, from its module (loaded the first time
// it's opened), without loading a new document. The service worker answers a
// reload or a typed address with the app shell, which renders the page the
// same way.
//
// The shell has <header id=header> and <main id=main data-root>; start() takes
// the route table and how to draw the header and title.
import { enqueue, runLoads } from "./action.js"
import { $, text, toast } from "./dom.js"
import type { Page, PageView, Query } from "./page.js"

export type Load<V extends PageView = PageView> = () => Promise<{ default: Page<V> }>

export interface RouterOptions<V extends PageView = PageView> {
    // Path (with a trailing slash) -> the page's module.
    routes: Record<string, Load<V>>
    // The document's title for a page's title.
    title?: (title: string) => string
    // The <header id=header> for the page, or for a page that failed to render
    // (undefined). Null hides the header.
    header?: (view: V | undefined) => unknown
    // Runs before a page renders, e.g. to note a login from the URL.
    beforeRender?: (url: URL) => unknown
}

let options: RouterOptions<any> = { routes: {} }

function routeOf(url: URL): Load | undefined {
    if (url.origin !== location.origin) return
    let path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`
    return options.routes[path]
}

let current: Page<any> | undefined
// The address of the page on screen, without its hash.
let drawn: string | undefined
// Each render takes a number; only the latest one is put on the page.
let latest = 0

function saveScroll() {
    history.replaceState({ ...history.state, scrollY: window.scrollY }, "")
}

async function headerHtml(view: PageView | undefined) {
    let header = options.header ? await options.header(view) : null
    return header == null ? `<header id=header hidden></header>` : text(header)
}

async function render(url: URL, scrollY: number | null) {
    let n = ++latest
    let load = routeOf(url)
    if (!load) {
        location.assign(url)
        return
    }
    let main: string, header: string, title: string
    let page: Page | undefined
    try {
        page = (await load()).default
        await options.beforeRender?.(url)
        let query: Query = Object.fromEntries(url.searchParams)
        let view = await page.render({ query, url })
        ;[main, header] = await Promise.all([text(view.main), headerHtml(view)])
        title = view.title
    } catch (e) {
        if (n !== latest) return
        console.error(`Couldn't render ${url}:`, e)
        let messages = (Array.isArray(e) ? e.flat(Infinity) : [e]).map((x: any) =>
            typeof x === "string" ? x : "Oops something happened which shouldn't have!",
        )
        page = undefined
        main = `<p>Sorry, that page couldn't be shown.</p>`
        header = await headerHtml(undefined)
        title = "Not found"
        toast(...messages)
    }
    if (n !== latest) return

    current = page
    drawn = sansHash(url)
    for (let { name } of Array.from(document.body.attributes)) document.body.removeAttribute(name)
    document.title = options.title ? options.title(title) : title
    let headerEl = $("header")
    if (headerEl) headerEl.outerHTML = header
    let mainEl = $("main")!
    mainEl.app = page?.actions
    mainEl.innerHTML = main
    runLoads()

    scrollTo(url, scrollY)
    // As a new document would (innerHTML doesn't), after the scroll above so
    // the field is brought into view; not when going back to a saved place
    // or to the link's #id.
    mainEl
        .querySelector<HTMLElement>("[autofocus]")
        ?.focus({ preventScroll: scrollY != null || !!url.hash })
    // The first time, for timing scripts.
    if (!performance.getEntriesByName("app:page").length) performance.mark("app:page")
    document.dispatchEvent(new CustomEvent("app:page", { detail: { url: url.href } }))
}

function sansHash(url: URL) {
    return url.origin + url.pathname + url.search
}

function scrollTo(url: URL, scrollY: number | null) {
    if (scrollY != null) {
        window.scrollTo(0, scrollY)
    } else if (url.hash) {
        document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView()
    } else {
        window.scrollTo(0, 0)
    }
}

// Opens the app's page at `href`, as a link to it would.
export function navigate(href: string, { replace = false } = {}) {
    let url = new URL(href, location.href)
    if (!routeOf(url)) {
        location.assign(url)
        return Promise.resolve()
    }
    saveScroll()
    if (replace) history.replaceState(null, "", url)
    else history.pushState(null, "", url)
    return render(url, null)
}

// Draws the page again, as it now is in the database, where it is scrolled, or
// just what changed if the page can (Page.refresh). After any action in
// progress, so the two don't draw over each other: an action that calls it
// mustn't wait for it, as it runs after that action.
export function refresh() {
    return enqueue(async () => {
        let url = new URL(location.href)
        let page = current
        if (page?.refresh) {
            let drawn = await page.refresh({ query: Object.fromEntries(url.searchParams), url })
            if (drawn !== false) {
                document.dispatchEvent(new CustomEvent("app:refresh"))
                return
            }
        }
        await render(url, window.scrollY)
    })
}

// Takes over the app's links, back and forward, and draws the page the
// address names.
export function start<V extends PageView>(o: RouterOptions<V>) {
    options = o
    history.scrollRestoration = "manual"

    document.addEventListener("click", (e) => {
        if (
            e.defaultPrevented ||
            e.button !== 0 ||
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey ||
            e.altKey
        )
            return
        let a = e.target instanceof Element ? e.target.closest("a[href]") : null
        if (!(a instanceof HTMLAnchorElement) || a.hasAttribute("download")) return
        if (a.target && a.target !== "_self") return
        let url = new URL(a.href)
        if (!routeOf(url)) return
        // A link to a part of this page.
        let here = new URL(location.href)
        // The browser scrolls to it; remember where this entry was for back.
        if (url.hash && sansHash(url) === sansHash(here)) {
            saveScroll()
            return
        }
        e.preventDefault()
        navigate(url.href)
    })

    window.addEventListener("popstate", () => {
        let url = new URL(location.href)
        // A link to a part of this page, or back and forward between its parts:
        // the page is already drawn, only the place on it changes.
        if (sansHash(url) === drawn) {
            scrollTo(url, history.state?.scrollY ?? null)
            return
        }
        render(url, history.state?.scrollY ?? 0)
    })

    return render(new URL(location.href), null)
}
