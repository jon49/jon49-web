// Registers the app's service worker, and when a new version of it is
// installed and waiting, shows a link in #sw-message that switches to it; the
// page then reloads.
// https://deanhume.com/displaying-a-new-version-available-progressive-web-app/
let reloading = false
// The first worker to take over the page (the first visit) needs no reload.
let hadController = !!navigator.serviceWorker?.controller
navigator.serviceWorker?.addEventListener("controllerchange", () => {
    if (reloading || !hadController) return
    reloading = true
    location.reload()
})

function offer(worker: ServiceWorker) {
    let box = document.getElementById("sw-message")
    if (!box || box.firstChild) return
    box.innerHTML = `<div class=inline><a id=skipWaiting href="#">Click here to update your app.</a></div>`
    box.querySelector("a")!.addEventListener("click", (e) => {
        e.preventDefault()
        worker.postMessage("skipWaiting")
    })
}

export function watchForUpdates(reg: ServiceWorkerRegistration) {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting)
    reg.addEventListener("updatefound", () => {
        let worker = reg.installing
        worker?.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) offer(worker)
        })
    })
}

// In development (Vite) the worker is the module /web/sw.ts; a build makes the
// classic script /web/sw.js, which it must stay: browsers that installed an
// earlier version registered it as one.
export function registerServiceWorker(dev: boolean, { scope = "/web/" } = {}) {
    if (!("serviceWorker" in navigator)) return
    navigator.serviceWorker
        .register(`${scope}${dev ? "sw.ts" : "sw.js"}`, { type: dev ? "module" : "classic" })
        .then(watchForUpdates, (e) => console.error("Service worker didn't register:", e))
}
