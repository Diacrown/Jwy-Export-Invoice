/** Reaching Supabase on networks that block *.supabase.co: the /sb route. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { pickRoute, routedFetch, viaProxy } from "../src/lib/supabaseRoute";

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
