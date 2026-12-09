/** Reaching Supabase from networks that block *.supabase.co.
 *
 *  On some networks the browser can't reach `<project>.supabase.co` at all, and
 *  sign-in fails with "Failed to fetch" (Dec 2026, a second device). The site
 *  forwards `/sb/*` to the Supabase project (a Netlify rewrite written at build
 *  time, and Vite's dev proxy — see vite.config.ts), so the app can talk to
 *  Supabase through its own address instead. Which way to go is decided once,
 *  with a small health probe: directly when Supabase answers, else through /sb.
 *  Pure functions; src/supabase.ts wires them into the client. */

export const PROXY_PATH = "/sb";
export type Route = "direct" | "proxy";
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const trimSlash = (s: string) => s.replace(/\/+$/, "");

/** The same Supabase address through this site's /sb proxy; any other URL is left alone. */
export function viaProxy(url: string, supabaseUrl: string, origin: string): string {
  const base = trimSlash(supabaseUrl);
  if (!base || !(url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`))) return url;
  return `${trimSlash(origin)}${PROXY_PATH}${url.slice(base.length)}`;
}

/** True when `base` answers Supabase's auth health check within `timeoutMs`. */
async function answers(base: string, apikey: string, fetchFn: FetchFn, timeoutMs: number): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${trimSlash(base)}/auth/v1/health`, { headers: { apikey }, signal: ctl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Directly when Supabase answers; through the proxy when only that answers;
 *  directly again when neither does, so the error the user sees is the real one. */
export async function pickRoute(supabaseUrl: string, origin: string, apikey: string, fetchFn: FetchFn, timeoutMs = 6000): Promise<Route> {
  if (await answers(supabaseUrl, apikey, fetchFn, timeoutMs)) return "direct";
  if (await answers(`${trimSlash(origin)}${PROXY_PATH}`, apikey, fetchFn, timeoutMs)) return "proxy";
  return "direct";
}

/** A fetch for createClient({ global: { fetch } }): every Supabase request goes
 *  the way `route()` settles on (asked once, then remembered by the caller). */
export function routedFetch(supabaseUrl: string, origin: string, route: () => Promise<Route>, fetchFn: FetchFn): FetchFn {
  return async (input, init) => {
    if ((await route()) !== "proxy") return fetchFn(input, init);
    if (typeof input === "string") return fetchFn(viaProxy(input, supabaseUrl, origin), init);
    if (input instanceof URL) return fetchFn(viaProxy(input.href, supabaseUrl, origin), init);
    const moved = viaProxy(input.url, supabaseUrl, origin);
    return fetchFn(moved === input.url ? input : new Request(moved, input), init);
  };
}
