// The page's queue: a sync and every other call to the server run one at a
// time. A page can start more than one at once (the sync button while
// auto-sync runs, deleting the account mid-sync), and two syncs in flight
// would each confirm keys against stale reads, a sync finishing after the
// device was cleared would write its data back, and two calls could each
// refresh the login token.

let running: Promise<unknown> = Promise.resolve()

// afterSync runs `f` once the sync in flight (if any) is done, and holds back
// any sync asked for meanwhile until `f` is done too.
export function afterSync<T>(f: () => Promise<T>): Promise<T> {
    let result = running.then(f, f)
    running = result.catch(() => {})
    return result
}
