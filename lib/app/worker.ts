// Asking the service worker to do what it alone does (@jon49/sw/app-worker.js):
// sync, and every other call to the server that needs the login token, which
// it refreshes. One worker serves every tab, and it runs these one at a time,
// so two can't refresh the token or sync at once.
//
// An app types `call` with its worker's operations:
//
//     export const call: Call<Ops> = workerCall
export type Ops = Record<string, (...args: any[]) => unknown>

export type Call<O extends Ops> = <K extends keyof O & string>(
    op: K,
    ...args: Parameters<O[K]>
) => Promise<Awaited<ReturnType<O[K]>>>

export async function call(op: string, ...args: unknown[]): Promise<any> {
    let registration = await navigator.serviceWorker.ready
    let worker = registration.active!
    return new Promise((resolve, reject) => {
        let { port1, port2 } = new MessageChannel()
        port1.onmessage = (e) => {
            port1.close()
            if ("error" in e.data) reject(e.data.error)
            else resolve(e.data.result)
        }
        worker.postMessage({ op, args }, [port2])
    })
}

// The worker's authFetch (its "fetch" operation). A network error comes back
// as status 0, as Response.error().
export async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
    let { headers, ...rest } = init
    let res = await call("fetch", url, {
        ...rest,
        headers: Object.fromEntries(new Headers(headers)),
    })
    if (res.status === 0) return Response.error()
    return new Response(res.status === 204 || res.status === 304 ? null : res.body, {
        status: res.status,
        headers: { "content-type": res.type },
    })
}
