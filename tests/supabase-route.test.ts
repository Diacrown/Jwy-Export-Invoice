/** Reaching Supabase on networks that block *.supabase.co: the /sb route. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { pickRoute, routedFetch, safeToRepeat, viaProxy } from "../src/lib/supabaseRoute";

const SB = "https://abcdefghijklmnop.supabase.co";
const SITE = "https://invoices.example.test";

/** A fake fetch: `up` says which hosts answer; anything else fails like a blocked network. */
function fakeFetch(up: { direct: boolean | "hang"; proxy: boolean }) {
  const calls: string[] = [];
  const fn = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(u);
    const direct = u.startsWith(SB);
    const state = direct ? up.direct : up.proxy;
    if (state === "hang") {
      return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    }
    return state ? Promise.resolve(new Response("{}", { status: 200 })) : Promise.reject(new TypeError("Failed to fetch"));
  };
  return { fn, calls };
}

describe("Supabase /sb route", () => {
  it("moves only Supabase addresses onto the site's /sb path, keeping path and query", () => {
    assert.equal(viaProxy(`${SB}/auth/v1/token?grant_type=password`, SB, SITE), `${SITE}/sb/auth/v1/token?grant_type=password`);
    assert.equal(viaProxy(`${SB}/storage/v1/object/sign/generated-invoices/x.xlsx?token=t`, `${SB}/`, `${SITE}/`),
      `${SITE}/sb/storage/v1/object/sign/generated-invoices/x.xlsx?token=t`);
    assert.equal(viaProxy("https://cdn.sheetjs.com/x.js", SB, SITE), "https://cdn.sheetjs.com/x.js");
    assert.equal(viaProxy(`${SB}evil.test/x`, SB, SITE), `${SB}evil.test/x`);
  });

  it("goes direct when Supabase answers, through /sb when only that answers, direct when neither does", async () => {
    assert.equal(await pickRoute(SB, SITE, "k", fakeFetch({ direct: true, proxy: true }).fn), "direct");
    const blocked = fakeFetch({ direct: false, proxy: true });
    assert.equal(await pickRoute(SB, SITE, "k", blocked.fn), "proxy");
    assert.deepEqual(blocked.calls, [`${SB}/auth/v1/health`, `${SITE}/sb/auth/v1/health`]);
    assert.equal(await pickRoute(SB, SITE, "k", fakeFetch({ direct: false, proxy: false }).fn), "direct");
  });

  it("gives up on a network that hangs instead of refusing", async () => {
    assert.equal(await pickRoute(SB, SITE, "k", fakeFetch({ direct: "hang", proxy: true }).fn, 50), "proxy");
  });

  it("switches to /sb when a direct request fails mid-session, and re-sends only what is safe", async () => {
    let blocked = false;
    const calls: string[] = [];
    const fn = (input: RequestInfo | URL): Promise<Response> => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(u);
      if (blocked && u.startsWith(SB)) return Promise.reject(new TypeError("Failed to fetch"));
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
    let current: "direct" | "proxy" = "direct";
    let probes = 0;
    const reroute = async () => { probes++; current = await pickRoute(SB, SITE, "k", fn); return current; };
    const f = routedFetch(SB, SITE, async () => current, fn, reroute);

    await f(`${SB}/rest/v1/invoices`);                                   // on a network that allows supabase.co
    blocked = true;                                                       // the device moves to one that doesn't
    const signIn = await f(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", body: "{}" });
    assert.equal(signIn.status, 200);
    assert.equal(current, "proxy");
    assert.equal(probes, 1);
    assert.equal(calls.at(-1), `${SITE}/sb/auth/v1/token?grant_type=password`);
    await f(`${SB}/rest/v1/invoices?select=id`);                          // later requests go straight to /sb
    assert.equal(calls.at(-1), `${SITE}/sb/rest/v1/invoices?select=id`);

    // A write that failed is not sent twice — the next one goes through /sb.
    current = "direct";
    await assert.rejects(f(`${SB}/rest/v1/invoices`, { method: "POST", body: "{}" }), /Failed to fetch/);
    assert.equal(current, "proxy");
    assert.equal(calls.filter((u) => u === `${SITE}/sb/rest/v1/invoices`).length, 0);
  });

  it("knows which requests are safe to send twice", () => {
    assert.equal(safeToRepeat(`${SB}/rest/v1/x`), true);
    assert.equal(safeToRepeat(`${SB}/rest/v1/x`, { method: "POST" }), false);
    assert.equal(safeToRepeat(`${SB}/auth/v1/token?grant_type=password`, { method: "POST" }), true);
  });

  it("sends the client's requests the chosen way", async () => {
    const f = fakeFetch({ direct: true, proxy: true });
    const viaSite = routedFetch(SB, SITE, async () => "proxy", f.fn);
    await viaSite(`${SB}/rest/v1/invoices?select=id`, { headers: { apikey: "k" } });
    await viaSite(new URL(`${SB}/auth/v1/user`));
    await viaSite(new Request(`${SB}/storage/v1/object/b/x`, { method: "POST", body: "x" }));
    const direct = routedFetch(SB, SITE, async () => "direct", f.fn);
    await direct(`${SB}/rest/v1/invoices`);
    assert.deepEqual(f.calls, [`${SITE}/sb/rest/v1/invoices?select=id`, `${SITE}/sb/auth/v1/user`, `${SITE}/sb/storage/v1/object/b/x`, `${SB}/rest/v1/invoices`]);
  });
});
