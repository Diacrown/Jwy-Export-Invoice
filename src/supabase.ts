/** Supabase client singleton + typed table helpers.
 *
 * All env vars that reach the browser are PUBLIC. The anon key is designed to
 * be shipped; RLS policies in the DB are what keep writes safe. NEVER put the
 * service-role key here.
 *
 * Networks that block *.supabase.co: the client asks once per tab whether
 * Supabase answers directly, and if not sends every request through this
 * site's /sb proxy (lib/supabaseRoute.ts, vite.config.ts).
 */
import { createClient } from "@supabase/supabase-js";
import { pickRoute, routedFetch, viaProxy, type Route } from "./lib/supabaseRoute";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  // Soft-fail: let the UI render a configuration-missing banner.
  console.warn("Supabase env vars missing. Set VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY.");
}

let routePromise: Promise<Route> | null = null;
let probing: Promise<Route> | null = null;

/** Ask the network now: directly if Supabase answers, else through /sb. */
function probe(): Promise<Route> {
  probing ??= (async () => {
    const r: Route = url && anonKey ? await pickRoute(url, location.origin, anonKey, (i, o) => window.fetch(i, o)) : "direct";
    if (r === "proxy") console.info("Supabase isn't reachable directly on this network; using this site's /sb route.");
    return r;
  })().finally(() => { probing = null; });
  return probing;
}

/** Direct or through /sb — probed on the first Supabase call of this page load
 *  (not remembered across reloads: the device may be on another network). */
function route(): Promise<Route> {
  routePromise ??= probe();
  return routePromise;
}

/** A direct request just failed at the network level: ask again, and stick to the answer. */
function reroute(): Promise<Route> {
  routePromise = probe();
  return routePromise;
}

export const supabase = createClient(url ?? "", anonKey ?? "", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  global: { fetch: routedFetch(url ?? "", location.origin, route, (i, o) => window.fetch(i, o), reroute) },
});

/** "Failed to fetch" and its kin: the browser never reached the server. */
export function isNetworkError(e: { name?: string; message?: string } | null | undefined): boolean {
  return !!e && (/fetch/i.test(e.name ?? "") || /failed to fetch|networkerror|load failed|network request failed/i.test(e.message ?? ""));
}

/** A Supabase link (e.g. a signed download URL) that opens on this network. */
export async function reachableUrl(link: string): Promise<string> {
  return (await route()) === "proxy" ? viaProxy(link, url ?? "", location.origin) : link;
}

export const BUCKET_RAW_SJ50 = import.meta.env.VITE_BUCKET_RAW_SJ50 ?? "raw-sj50";
export const BUCKET_VENDOR = import.meta.env.VITE_BUCKET_VENDOR_SDJJB ?? "vendor-sdjjb";
export const BUCKET_GENERATED = import.meta.env.VITE_BUCKET_GENERATED ?? "generated-invoices";
