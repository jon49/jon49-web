// The script of an app's login, register, forgot-password and reset-password
// pages: plain HTML pages outside the service worker, whose forms post JSON to
// ImageBase's /api/auth/v1/*. The login tokens go into the same IndexedDB
// store (idb-keyval's "keyval-store") the app and its service worker read.
//
// - /login?logout ends the session on the server and forgets it here.
// - The reset page's form takes the code from the link (?password_reset_code,
//   or the older ?token), and shows once it has one (#no-token says it's
//   missing otherwise).
// - Register and reset: the two passwords must match.
// - After a login: /web/?login=success, or ?return=/web/... (in-app paths
//   only).
const doc = document
const params = new URLSearchParams(location.search)

function idb(mode, f) {
    return new Promise((resolve, reject) => {
        let req = indexedDB.open("keyval-store", 1)
        req.onupgradeneeded = () => req.result.createObjectStore("keyval")
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
            let db = req.result
            let tx = db.transaction("keyval", mode)
            let result = f(tx.objectStore("keyval"))
            tx.oncomplete = () => (db.close(), resolve(result.result))
            tx.onerror = tx.onabort = () => reject(tx.error)
        }
    })
}
const idbGet = (key) => idb("readonly", (store) => store.get(key))
const idbSet = (key, value) => idb("readwrite", (store) => store.put(value, key))

async function logout() {
    try {
        let refresh_token = await idbGet("refresh_token")
        if (refresh_token) {
            await fetch("/api/auth/v1/logout", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ refresh_token }),
            })
        }
    } catch (err) {
        console.error(err)
    }
    await Promise.all([
        idbSet("auth_token", null),
        idbSet("refresh_token", null),
        idbSet("csrf_token", null),
        idbSet("loggedIn", false),
    ]).catch(() => {})
    location.href = "/web/?loggedOut=true"
}
if (location.pathname.startsWith("/login") && params.has("logout")) {
    logout()
}

let resetForm = doc.querySelector("form[action$='/reset_password/update']")
let resetCode = params.get("password_reset_code") || params.get("token")
if (resetForm && resetCode) {
    resetForm.password_reset_code.value = resetCode
    resetForm.hidden = false
    doc.getElementById("no-token")?.remove()
}

doc.addEventListener("change", (e) => {
    let form = e.target.form
    if (!form?.password_repeat || !e.target.name.includes("assword")) return
    form.password_repeat.setCustomValidity(
        form.password.value === form.password_repeat.value ? "" : "Passwords do not match.",
    )
})

async function saveTokens({ auth_token, refresh_token, csrf_token }) {
    await Promise.all(
        [
            auth_token != null && idbSet("auth_token", auth_token),
            refresh_token != null && idbSet("refresh_token", refresh_token),
            csrf_token != null && idbSet("csrf_token", csrf_token),
            idbSet("loggedIn", true),
        ].filter(Boolean),
    )
}

function formToJson(form) {
    let obj = {}
    new FormData(form).forEach((v, k) => (obj[k] = v))
    return obj
}

doc.addEventListener("submit", async (e) => {
    e.preventDefault()
    const form = e.target
    const action = form.action
    const payload = formToJson(form)

    let response
    try {
        response = await fetch(action, {
            method: form.method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        })
    } catch {
        writeMessage("Network error. Please try again.")
        return
    }

    let data
    if (response.headers.get("content-type")?.includes("application/json")) {
        try {
            data = await response.json()
        } catch {}
    }

    if (!response.ok) {
        writeMessage(data?.message || data?.error || friendlyStatus(response.status, action))
        return
    }

    if (action.includes("/api/auth/v1/login")) {
        if (data?.auth_token) await saveTokens(data)
        // e.g. /login?return=/web/join/?code=... from an invite link. Only
        // in-app paths, so the param can't send anyone off-site.
        let back = params.get("return")
        location.href = back?.startsWith("/web/") ? back : "/web/?login=success"
        return
    }

    if (action.includes("/api/auth/v1/register")) {
        // The server requires email verification before login works. Don't
        // attempt auto-login — direct the user to check their email.
        writeMessage(
            "Registration received. Check your email for a verification link, then log in.",
        )
        return
    }

    if (action.includes("/api/auth/v1/reset_password/update")) {
        // Logging the user in after a reset requires their email; just send
        // them to /login.
        location.href = "/login"
        return
    }

    if (action.includes("/api/auth/v1/reset_password/request")) {
        writeMessage("If that email is registered, a reset link will be sent.")
        return
    }
})

// The server refuses with 429 a second reset email within an hour, and a login
// after 10 failures in 15 minutes (ImageBase auth.goose).
function friendlyStatus(status, action = "") {
    if (status === 429) {
        if (action.includes("/api/auth/v1/reset_password/request")) {
            return "A reset email was already sent in the last hour. Check your inbox (and spam), or try again in an hour."
        }
        if (action.includes("/api/auth/v1/login")) {
            return "Too many failed logins. Please wait 15 minutes and try again."
        }
        return "Too many attempts. Please try again later."
    }
    if (status >= 500) {
        return "The server is temporarily unavailable. Please try again in a moment."
    }
    return `Something went wrong (error ${status}). Please try again.`
}

// The message can come from the server, so it is set as text, not HTML.
function writeMessage(msg) {
    let message = doc.createElement("p")
    message.className = "message"
    message.textContent = msg
    doc.querySelector("main").prepend(message)
}
