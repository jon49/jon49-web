// The login tokens, kept in idb-keyval's default store under "auth_token",
// "refresh_token", "csrf_token" and "loggedIn" (the auth pages write them:
// @jon49/web/auth-page.js), and authFetch, which sends them.
import { getMany, set } from "idb-keyval"

const REFRESH_URL = "/api/auth/v1/refresh"

export interface AuthTokens {
    auth_token: string
    refresh_token: string
    csrf_token?: string
}

export async function authTokens(): Promise<AuthTokens | undefined> {
    let [auth_token, refresh_token, csrf_token] = await getMany<string | undefined>([
        "auth_token",
        "refresh_token",
        "csrf_token",
    ])
    if (!auth_token) return
    return { auth_token, refresh_token: refresh_token ?? "", csrf_token }
}

export async function setAuthTokens(tokens: AuthTokens): Promise<void> {
    await Promise.all([
        set("auth_token", tokens.auth_token),
        set("refresh_token", tokens.refresh_token),
        tokens.csrf_token != null ? set("csrf_token", tokens.csrf_token) : Promise.resolve(),
        set("loggedIn", true),
    ])
}

export async function clearAuthTokens(): Promise<void> {
    await Promise.all([
        set("auth_token", null),
        set("refresh_token", null),
        set("csrf_token", null),
    ])
}

export async function setLoggedIn(loggedIn: boolean): Promise<void> {
    await set("loggedIn", loggedIn)
    if (!loggedIn) await clearAuthTokens()
}

export async function isLoggedIn(): Promise<boolean> {
    let [loggedIn, authToken] = await getMany(["loggedIn", "auth_token"])
    return !!(loggedIn || authToken)
}

// Status 0 is not a real HTTP status: it's a network error's
// (`Response.error()`), when the request never reached the server.
export const OFFLINE_STATUS = 0

// Fetches `/api/*` with the login token. The token lasts an hour, so on a 401
// it is refreshed once, saved, and the request sent again. Still 401: logged
// out. With no token at all, a 401 without asking the server.
export async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
    let tokens = await authTokens()
    if (!tokens) {
        await setLoggedIn(false)
        return new Response(null, { status: 401 })
    }

    let res = await fetchWithToken(url, init, tokens.auth_token)

    if (res.status === 401 && tokens.refresh_token) {
        let refreshed = await refreshAuthToken(tokens.refresh_token)
        if (refreshed) {
            await setAuthTokens({ ...tokens, auth_token: refreshed })
            res = await fetchWithToken(url, init, refreshed)
        }
    }

    if (res.status === 401) await setLoggedIn(false)

    return res
}

function fetchWithToken(url: string, init: RequestInit, authToken: string) {
    return fetch(url, {
        ...init,
        headers: {
            ...(init.headers as Record<string, string>),
            Authorization: `Bearer ${authToken}`,
        },
        credentials: "same-origin",
        mode: "same-origin",
    }).catch(() => Response.error())
}

async function refreshAuthToken(refreshToken: string): Promise<string | null> {
    try {
        let res = await fetch(REFRESH_URL, {
            method: "POST",
            body: JSON.stringify({ refresh_token: refreshToken }),
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            mode: "same-origin",
        })
        if (!res.ok) return null
        let json = await res.json()
        return typeof json?.auth_token === "string" ? json.auth_token : null
    } catch {
        return null
    }
}
