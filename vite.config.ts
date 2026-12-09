import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** /sb/* → the Supabase project, for networks that block *.supabase.co
 *  (src/lib/supabaseRoute.ts). On Netlify it is a `_redirects` rule written into
 *  dist at build time — Netlify reads it before netlify.toml, so it runs ahead of
 *  the SPA fallback — built from VITE_SUPABASE_URL, the same value the bundle uses. */
function supabaseRewrite(target: string): Plugin {
  return {
    name: "supabase-sb-rewrite",
    apply: "build",
    generateBundle() {
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(target)) return;
      this.emitFile({ type: "asset", fileName: "_redirects", source: `/sb/*  ${target.replace(/\/+$/, "")}/:splat  200!\n` });
    },
  };
}

export default defineConfig(({ mode }) => {
  const target = loadEnv(mode, process.cwd(), "VITE_").VITE_SUPABASE_URL ?? "";
  const proxied = /^https:\/\//.test(target);
  return {
    plugins: [react(), supabaseRewrite(target)],
    server: {
      port: 5173,
      host: "127.0.0.1",
      // The same /sb route in development.
      proxy: proxied ? { "/sb": { target, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/sb/, "") } } : undefined,
    },
    build: { target: "es2022", sourcemap: true },
  };
});
