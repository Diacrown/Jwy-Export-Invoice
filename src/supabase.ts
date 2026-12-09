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

const ROUTE_KEY = "sb-route";
let routePromise: Promise<Route> | null = null;

/** Direct or through /sb — probed on the first Supabase call, kept for this tab. */
function route(): Promise<Route> {
  routePromise ??= (async () => {
    try {
      const saved = sessionStorage.getItem(ROUTE_KEY);
      if (saved === "direct" || saved === "proxy") return saved;
    } catch { /* storage blocked: just probe */ }
    const r: Route = url && anonKey ? await pickRoute(url, location.origin, anonKey, (i, o) => window.fetch(i, o)) : "direct";
    try { sessionStorage.setItem(ROUTE_KEY, r); } catch { /* fine */ }
    if (r === "proxy") console.info("Supabase isn't reachable directly on this network; using this site's /sb route.");
    return r;
  })();
  return routePromise;
}

export const supabase = createClient(url ?? "", anonKey ?? "", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  global: { fetch: routedFetch(url ?? "", location.origin, route, (i, o) => window.fetch(i, o)) },
});

/** A Supabase link (e.g. a signed download URL) that opens on this network. */
export async function reachableUrl(link: string): Promise<string> {
  return (await route()) === "proxy" ? viaProxy(link, url ?? "", location.origin) : link;
}

export const BUCKET_RAW_SJ50 = import.meta.env.VITE_BUCKET_RAW_SJ50 ?? "raw-sj50";
export const BUCKET_VENDOR = import.meta.env.VITE_BUCKET_VENDOR_SDJJB ?? "vendor-sdjjb";
export const BUCKET_GENERATED = import.meta.env.VITE_BUCKET_GENERATED ?? "generated-invoices";
