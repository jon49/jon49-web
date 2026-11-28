// When to sync in the background: once per browser session, and again a moment
// after each change (`db:changed` on document; a burst of edits makes one
// sync). A sync asked for while one runs waits for it, then runs once more.
// Errors are logged, not shown: the app's sync button reports them.
//
// `window.e2eAutoSyncOff = true` turns it off, for tests that sync when they
// choose.
export interface AutoSyncOptions {
    sync: () => Promise<unknown>
    // True: skip this one (e.g. during a match).
    skip?: () => boolean | Promise<boolean>
    // Called on every db:changed, before the wait (e.g. to redraw a count).
    changed?: () => unknown
    debounce?: number
    // The sessionStorage key that marks the session's first sync as done.
    sessionKey?: string
}

export function startAutoSync({
    sync,
    skip,
    changed,
    debounce = 1500,
    sessionKey = "auto-sync:init",
}: AutoSyncOptions) {
    let inflight: Promise<void> | null = null
    let pending = false
    let timer: number | undefined

    async function skipped() {
        if ((window as any).e2eAutoSyncOff) return true
        return !!(await skip?.())
    }

    async function run() {
        if (await skipped()) return
        try {
            await sync()
        } catch (e) {
            console.warn("auto sync failed", e)
        }
    }

    function trigger() {
        if (inflight) {
            pending = true
            return
        }
        inflight = run().finally(() => {
            inflight = null
            if (pending) {
                pending = false
                trigger()
            }
        })
    }

    document.addEventListener("db:changed", () => {
        changed?.()
        clearTimeout(timer)
        timer = window.setTimeout(trigger, debounce)
    })

    // Once per browser session. If it's skipped now, it can run after the
    // next change.
    ;(async () => {
        try {
            if (sessionStorage.getItem(sessionKey) || (await skipped())) return
            sessionStorage.setItem(sessionKey, "1")
        } catch {}
        trigger()
    })()
}
