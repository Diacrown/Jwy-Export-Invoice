# CLAUDE.md — context for Claude Code

This file is auto-loaded by Claude Code on every session in this repo. It
is the single place to catch up on what the project is, where it stands,
and what to do next. Read it start to finish before touching code.

## What this project is

A browser-based generator for DIACROWN's jewellery export invoices. It
replaces the Accounts team's current manual process of hand-typing the
`EXP*/<FY> MASTER DETAILS.xlsx` workbook each time a shipment leaves India.

**Input (from Nov 2026): the `SDJ-JB-<nnn> … .xls` file from Swan Diamond
Jewellery LLP — only sheet 2, "Packing List".** Sheet 1 (Swan's tax invoice)
is ignored by this module. The packing list carries per piece: style, item,
KT, colour, qty, gross / net wt, studding pcs & carats per shape, colour
stones ("Col Stn"), **Labour ₹/g**, **Region** (M/B/S, display only) and a
product **Category** ("Lab Studded", "Semi-Mined", "Mount", "Gemstone Semi"…).
Older `SJ-50 DCJ … pcs.xls` files still parse (with or without Stock No.).

**Optional second input: the Main File** (the production tracker in Google
Sheets). Best as the **Invoice Feed** tab that `apps-script/InvoiceFeed.gs`
builds for one shipment (Invoice Feed menu → paste job nos / select rows / filter →
download .csv); the raw "Main WS" tab as .csv still works for filling only.
It fills certificate numbers and centre-stone colour/clarity and shows each
piece's ship-to account. With no packing list, the feed alone starts an
invoice — each feed row becomes a piece (KT, colour, item, stone type, centre /
side stones, cert, grade) and the clerk types the gross weight. Main WS has no
weights (its Nt Wt column is empty), no labour, no USD/ct rates, no CVD/HPHT
and no invoice-level figures.

**Optional third input: the stone memo** from the diamond stock system — best
as the **memo register `MEMO.xlsx`** (every memo to Swan, one row per memo
line, 83 columns: Txn#, Pos, IT SS/PP, Item# LGW…/W…, Desc, StnType WHD/LGD/SAP…,
Shp RND/OVL/PSH/TAP…, Col, Cla, Units issued, Ret booked back, Bal, QPrice =
USD/ct, Ref# = job no., Lab + Cert#, Units2 = pcs). The older
`AR<nnnnnn>.xlsx` memo-return reports (Memo #, Desc, Ret Units, Price, Ref No,
Memo Units2) still work. Matched to pieces by Cust PO = Ref# / Ref No and to
studding rows by shape; it fills the USD/ct, colour & clarity, certificate and
DIA DETAILS (CVD/HPHT). Memo files dropped in the packing-list box are moved to
it automatically.

Typed by the clerk in the app: USD-per-ct for rows the stone memo doesn't
cover, any certificate / grade still missing (stones register autofills repeats), buyer, bank,
gold rate + purity + Diamond India invoice no., invoice and labour FX, package
weight.

The generated workbook has two sheets — `INVOICE` (ships with the
parcel) and `CUSTOMS PL` (packing list + value-addition worksheet).

**Non-goals.** Not an ERP replacement. Not a redesign of the invoice
layout. **Byte-for-byte compatibility with the manual workbook is a hard
requirement** — the shipping-bill process reads specific cells.

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | React 18 + Vite + TypeScript, deployed to Netlify |
| Data | Supabase Postgres with row-level security |
| Files | Supabase Storage — three private buckets (`raw-sj50`, `vendor-sdjjb`, `generated-invoices`) |
| Auth | Supabase Auth; write access gated on `app_metadata.role in ("accounts","admin")` |
| xlsx I/O | SheetJS (`xlsx@0.18.5`) for reading, ExcelJS for writing — both run in the browser |
| Money | `decimal.js` throughout; Excel cell conversion only at the boundary |
| No backend | all business logic is in-browser; Netlify just serves static assets |

## Where to find what

```
src/
  types.ts                   domain types (Piece, Lot, LotTotals, inputs)
  lib/
    mappings.ts              SJ-50 → invoice value lookups (KT, colour, category)
    calculations.ts          all §5 formulas, numbered to match docs/01-*.md
    grouping.ts              pieces → lots by (KT, Color, JewelleryType)
    validators.ts            V1–V17 as pure functions
    mainws.ts                Main WS lookup: match by job, normalise certs/grades, split centre stone, buyer hint
    mainfeed.ts              Invoice Feed rows → pieces; merge with the packing list (extras unticked)
    stonememo.ts             stone memo (AR…) lines → USD/ct, grade, cert, CVD per studding row; split by price
  parsers/
    sj50.ts                  SheetJS SJ-50 reader with shape auto-detection
    sdjjb.ts                 SDJ-JB vendor-invoice reader (labour rate)
    mainws.ts                Invoice Feed / Main WS .csv / Main File .xlsx reader (columns found by heading)
    stonememo.ts             stone memo reader: MEMO.xlsx register or AR… returns (layout and columns found by heading)
  generators/
    xlsx.ts                  ExcelJS workbook writer — biggest known gap lives here
  storage/
    settings.ts              loads app_settings, hsn_table, labor_rates
    lookups.ts               generic dropdown lookup CRUD
    invoices.ts              persists invoices + lots + pieces + diamonds + audit
  components/
    App.tsx (one file up)    auth gate, invoice-wizard state + actions, view routing
    Shell.tsx                navy sidebar (top bar < 960px) + wizard Stepper
    ui.tsx                   Card, Field, Badge, Callout, Kpi, ActionBar, ConfirmDialog, fmt* helpers
    steps/                   Upload / Pieces / Details / Review / Generate step screens + form.ts (form state, validation)
    Dashboard.tsx            Invoices list: KPIs, search/status/country filters, download, void (dialog)
    Settings.tsx             app_settings / base-lock touch / HSN / labour-rate editor
    Dropdown.tsx             overridable dropdown with inline Add-new
    Toast.tsx, Skeleton.tsx  UX primitives
  styles/index.css           DIACROWN finance-console theme (tokens on :root), mobile card-stack tables
supabase/schema.sql          20 tables + RLS + seeded lookups — paste into SQL editor
docs/
  01-workflow-analysis.md    business problem, formulas, HSN rules
  02-gaps-and-build-spec.md  what's decided, what's open
  03-handoff-2026-11-23.md   the latest handoff brief (read this second)
apps-script/                 InvoiceFeed.gs (sidebar HTML inside) — add as its OWN file in the Main File, never over Code.gs (README inside)
scripts/local-run.ts         node runner: parse → compute → write xlsx, optional diff vs a manual workbook
tests/                       node:test suites + helpers that read the real sample workbooks
supabase/migrations/         run after schema.sql, in date order: 2026-11-23 recovered business rules; 2026-12-14 re-open columns (buyer's order no., lot made)
.env.example                 the two Supabase keys to fill in locally
netlify.toml                 build + security headers
```

## Current state (as of 2026-11-23, branch `fix/manual-workbook-parity`)

**Live on Netlify** from `main` (login works). This branch closes the
blockers found when the pipeline was run against the real samples — see
"Business rules recovered" below. **Before deploying this branch, run
`supabase/migrations/2026-11-23-manual-workbook-rules.sql`** in the Supabase
SQL editor (the app keeps working without it, but Settings saves, the new
invoice columns and bank addresses need it).

Verified:
- `npm test` — 109 tests (3 re-open round trip, 3 invoices CSV, 10 per-lot settings + 7 % rule, 6 for the /sb Supabase route, 15 Main WS lookup + 33 Invoice Feed, incl. the Apps
  Script run in a node sandbox next to a made-up "other script" with the same
  global names, + 22 stone memo — all on made-up rows, plus SDJ-JB-060 checks
  against AR180110/111 and MEMO.xlsx that run when those files are present). Reconciled to the cent against three manual
  invoices: **EXP535** (C&F 9296.84), **EXP546**, and **EXP615** — the
  newest (29.10.2026), with AR derived from the gold rate and labour from the
  sheet, no hand values replayed. SDJ-JB-058's Packing List parses to 12
  pieces / 5 lots with sheet 1 ignored. Tests read samples from the parent
  folder (or `JWY_SAMPLES_DIR`) plus `JWY_EXTRA_SAMPLES_DIR` for files not
  yet filed there (SDJ-JB-058, SJ-50 29.10, EXP615 were in Downloads); each
  suite skips if its file is absent — sample data is never committed.
- Full UI flow run in a browser against a local mock of Supabase:
  upload → pieces (include/exclude, split rows, stones-register autofill) →
  form → review → generate → re-generate (replaces the earlier save).
- NOT yet run against the real Supabase project — local `.env` still holds
  the placeholder keys.

## Business rules recovered from the manual workbooks

| Rule | Evidence |
|---|---|
| **AR base-gold lock** = round(net wt, 2) × touch[KT] × base rate; touch 9K .385, 14K .595, 18K .760 | every AR in EXP535–EXP615 |
| **Base rate = gold rate (USD/oz) × 0.0321199**, 3 dp → 139.395 @ 4339.8413, 135.176 @ 4208.4878 | EXP535–573 and EXP615 (EXP602 kept 139.395 after the gold rate moved, so the form allows an override) |
| AR rounded to 2 dp on EXP570/573/602/615, full precision on EXP535/546/553 → form option, default rounded | EXP615 R0210 vs EXP535 B00718 |
| Gross weight printed at 2 dp on EXP535/EXP615, 3 dp on EXP570 → form option, default 2 dp | EXP615 5.808 → 5.81 |
| MFG (AK) = ROUND(P − AR + K × labour/FX + AZ, 2); AZ default $10 (EXP553/602 use 20/35/50 on some pieces) | AR→BA chain |
| Labour rate is **per piece** — read from the packing list's Labour column ("2000/gm"); Settings rate per KT only fills gaps | EXP535 lot 2, EXP615 |
| Type / semi-mount come from the product **Category** column when present, not Remarks | EXP615: B00724 remark "MINED SEMI" under "Mined Studded" → not semi; M00334 "Semi-Mined" → semi |
| Diamond lots print "…STUDDED WITH **NATURAL** DIAMONDS" (EXP615); EXP535 printed "…WITH DIAMONDS" — HSN tail is a Setting | EXP615 lots 2–4 |
| Region (M/B/S) is not the invoice split — EXP615 (B-JEW) holds M, B and S pieces | EXP615 lot 1 |
| Labour FX (CUSTOMS PL!AU) can differ from invoice FX | EXP535 95.10 vs 95.35; EXP546 95.25 vs 92.10 |
| Lots group by **(KT number, type, semi-mount)**; colours merge ("YELLOW & WHITE"); 18K-PD shares the 18K lot; palladium is not printed | EXP535 lot 2 |
| Wastage = min(4 %, HSN max) → mounting lots 2 % | EXP535 lot 3, EXP553 lot 2, EXP573 |
| Clerk may split one SJ-50 shape row by sieve size with different rates | EXP546 Round 54 pcs → 24/13/17 |
| Colour stones sit in the diamond columns with DIA DETAILS "SEMI-PRECIOUS STONE" | EXP570 lot 3 |
| One SJ-50 can feed two buyers' invoices; vendor packing lists add pieces | 05.10 → EXP546 + EXP553; B00718 from SDJ-JB-045 |
| Main WS row = packing-list **Cust PO = JobNo** ("6930-PD" → job 6930). Style no. is not a key: it repeats across jobs and is typed differently (R0221-**O**0200 vs R0221-**0**200) | SDJ-JB-058, SJ-50 29.10 vs Main WS |
| Certificate prints as **IGI-LG830606356**; Main WS has "IGI 830606356" in Remarks or "LG…" in Cert No.; grade prints **D-VS1** (Main WS "Oval D/VS1") | EXP615 lot 1 = Main WS, all 5 |
| A fancy centre stone shares Swan's row with its same-shape side stones; the manual splits it (MARQUISE 5/5.03 → 1/4.56 certified + 4/0.47) | EXP615 B00797, B00803 |
| Main WS ShipTo follows the piece's region, **not** the invoice buyer — mixed shipments went to Brisbane | EXP615, EXP616 |
| Main WS has no weights: Nt Wt is filled on 1 row of ~10 000; KT/colour sit in MetalType/MetalColor, Metal KT/COL and the Remarks "18KTWG" | Main WS, Nov 2026 |
| Stone memo (AR…) **Ref No = Cust PO**; its lines add up to Swan's diamond carats job by job (15 of 17 jobs; 8057 and 7829 had no memo line). Shapes are written differently: CCRMB = RADIANT, CMB / Long Cushion = CUSHION, Tapper = Taper, Prn = Princess | SDJ-JB-060 vs AR180110 + AR180111 |
| One packing-list row can be several memo parcels at different prices (P00177 taper 0.72 ct = 0.37 @ 586.78 + 0.24 @ 657.60 + 0.11 @ 485.61) → split one row per price, pcs from the memo pro rata | AR180111 |
| Memo "Ret Units2" / "Bal. Units2" are not piece counts in the export; pieces = Memo Units2 when the whole line came back | AR180110, AR180111 |
| **The stone memo's Price is the USD/ct printed on the invoice** (DIA. RATE, CUSTOMS PL!AC). Filled as an editable value, shaded gold | Confirmed by the user, 2 Dec 2026; fits EXP615's typed stock prices (Round SI 295.00) |
| In the memo register the price is **QPrice** (= the AR "Price"); NUP (USD) is amount ÷ carats rounded (71.00 vs 70.93) and CP (USD) is cost (302.84 vs 210.00) | MEMO.xlsx vs AR180110/111, every shared line |
| Register **Cla wins over the description**: W090246 reads "SI2" but Cla is SI3, and EXP615 printed WHITE-SI3 @ 295.00. Col TW / WH print as WHITE, D/E/F as is | MEMO.xlsx, EXP615 M00334 |
| Register Ref# is filled from SA180123 on; older lines carry the job at the start of Remarks ("1924-01 (1.80MM)") or in the description ("(1480)") | MEMO.xlsx |
| A memo line not booked back yet (Ret 0) can already be in the shipment: 8057 and 7829 in SDJ-JB-060 were open on SA180168 → priced from Units issued, with a note to book the return | MEMO.xlsx vs SDJ-JB-060 |
| Each lot is **HANDCRAFTED or MECHANIZED**, printed in the lot block (INVOICE!H, the "UOM" row). A mechanized lot's wastage ceiling is the norms' mechanized column: studded 2.8 %, plain 0.9 %, mounting 0.4 % (handcrafted 4 / 2.25 / 2 %) — `lib/grouping.ts` MECHANIZED_MAX_WASTAGE until the HSN table has its own column | HSN norms PDF (ITC-HS 04.02.2025); Accounts' notes, Dec 2026. Every manual invoice so far printed HANDCRAFTED |
| **Value addition ≥ 7 % on every lot** (company rule) — stricter than the HSN minimum for mounting 2.5 %, plain 3.5 %, colour stone 6 %. V6 blocks; Review's "Raise add-on to 7%" adds the smallest whole cent to each piece's MFG add-on (AZ) in that lot | Accounts' notes, Dec 2026; every manual lot already ≥ 7 % (lowest EXP602 lot 1, 7.50 %) |
| Wastage % and labour ₹/g can be set **per lot** (Details → Lots). A lot's labour rate replaces every piece's own rate in that lot (Swan's Labour column / Settings); "Apply to all lots" copies it. The old "wastage override (all lots)" field is gone | Accounts' notes, Dec 2026 |

Manual-file inconsistencies the app deliberately does NOT copy: EXP535
rounded gross weights to 2 dp ($0.96 total effect — the SJ-50's own net-wt
column agrees with the 3-dp values); AR sometimes typed at 2 dp (enter as an
override); EXP546 INVOICE total is 0.3¢ off its own CUSTOMS PL; PAN/GST
labels swapped; C&F adds discount/commission instead of subtracting.

## Open items (need a business answer, not code)

1. **Confirm the IndusInd SWIFT/IFSC.** Manual workbooks print
   INDBINBBBOO / INDB0000342; the seed has INDBINBB / INDB0000018. The
   migration has a commented-out UPDATE — uncomment once Accounts confirms.
2. **Preferential agreement per destination** — samples use NCPTI and
   ECTA-AU for Australia and NCPTI for UK. Buyer defaults print when none is
   picked; confirm the rule for NZ / UK / USA / EU.
3. **Rounding** — the app defaults to the newest invoice (EXP615): gross
   2 dp, AR 2 dp. Both are form checkboxes; confirm with Accounts.
3b. **Base-lock rate** — default gold × 0.0321199 fits EXP535 and EXP615 but
   not EXP602. Ask Accounts how they pick it.
3c. **Precious stone + mined diamonds on one piece** (SDJ-JB-058 B00469-R,
   "Mined, Precious gemstone Studded") is classed as studded-with-diamonds
   (HSN 71131913); the ruby sits in the studding rows as PRECIOUS STONE.
3d. **Buyer's order no. per lot, "as per Swan file"** — which column of Swan's
   packing list (Cust PO / style no. / bag no. / Swan invoice no.)? Accounts
   to confirm. Today it is one invoice-level field (INVOICE!I7), and every
   manual invoice left it blank.
4. **Diamond India purchase invoice format** — still no sample, so gold rate
   / purity / invoice no. are typed on the form.
5. **Byte-identical output is not achievable** (ExcelJS ≠ Excel, and the
   manual layout itself shifts with lot count). The generator reproduces the
   EXP535 layout, labels, header/lot-block cell addresses and the full
   formula chain; it omits the 700-row state/district list in AF:AL and uses
   a page break instead of a repeated page-2 header.

## What's done, what works

| Area | Status |
|---|---|
| Parser | ✅ SDJ-JB "Packing List" sheet only (sheet 1 ignored), SJ-50s with or without Stock No., Labour / Region / product Category / Col Stn columns, multiple blocks per sheet, multi-file merge, wrong-file detection |
| Business logic | ✅ rules above; reconciles to EXP535 and EXP546 |
| Generator | ✅ EXP535 layout: IF-chain buyer/bank staging (Q11/Q24), lot blocks, totals, A/C OF GOLD, PURCHASE DETAILS ledger, live CUSTOMS PL formulas incl. AR→BA |
| Validators | ✅ V1–V17 incl. V4 split totals, per-lot V5, V8 FX drift, V10, V12 gold balance, V16 config, V17 gross weight |
| UI | ✅ Finance-console design (navy sidebar, gold accent, Inter): 5-step wizard with stepper + sticky action bar showing running stats; drag-and-drop upload; Pieces with search, "Needs input" filter, progress, collapsible cards, stones-register autofill, split rows, AR/AZ tuning tucked away; Details in cards with live errors and an Advanced section; Review with status banner, KPIs, lot totals, readable checks; Generate with re-download; Invoices list with KPIs and void dialog; Settings in cards |
| Persistence | ✅ re-generate replaces the earlier save; gold purchase + drawdown ledger; stones register with times_seen; base lock used per piece |
| Main File | ✅ optional Main WS upload fills empty certificate / centre-grade cells (shaded blue), splits a shared centre-stone row, notes two-cert or carat mismatches, picks the buyer only when every piece has one ship-to; reproduces EXP615's certs and splits |
| Invoice Feed | ✅ `apps-script/InvoiceFeed.gs` builds a cleaned one-shipment tab (job list / selection / filter, amber Check notes, CSV download); the app builds pieces from it (feed alone, or extras next to a packing list, unticked) with gross / net / labour fields and V17 "every piece has a gross weight". The first install (27 Nov 2026) replaced the Main File's own "📦 PO Actions" menu: its `onOpen` and other global names clashed with the sheet's scripts (removing it restored them). The script is now namespaced in `DCInvoiceFeed`, declares no `onOpen`, and wraps the sheet's existing `onOpen` to add a separate "🧾 Invoice Feed" menu after it. It must be the LAST file in the editor list. Installed in the real Main File as its own file (Dec 2026) |
| Stone memo | ✅ optional MEMO.xlsx register or AR… returns (own box, or auto-moved from the packing-list box) fills empty USD/ct, grade, certificate and CVD/HPHT per studding row (rates shaded gold), splits a row the memo prices at several prices, notes carat / piece / certificate / lab-vs-natural mismatches and memos not booked back, lists pieces with no memo line and counts the memo's other jobs; SDJ-JB-060 + MEMO.xlsx → all 17 pieces with stones fully priced (the AR returns alone: 15) |
| Lots | ✅ Details → Lots: per lot Handcrafted / Mechanized (printed on the invoice, sets the wastage ceiling), wastage % and a lot-wide labour rate with "apply to all lots"; V5 checks wastage against the lot's own ceiling; V6 enforces 7 % value addition with a one-click add-on fix on Review |
| Re-open | ✅ Invoices → **Open** puts a saved invoice back in the wizard (Pieces step) with its details, pieces, stones, rates and lot settings (`storage/invoices.ts` loadInvoice → `components/steps/reopen.ts` restoreInvoice); figures that were automatic come back blank so they follow a change, typed ones stay; generating again replaces the save and keeps the stored packing-list file. Buyer's order no. and lot Handcrafted / Mechanized need `supabase/migrations/2026-12-14-reopen-invoices.sql` — without it saves skip those columns |
| CSV export | ✅ Invoices → **Export CSV**: the rows shown (search and filters applied), amounts as numbers, ISO dates, formula-safe cells (`lib/csv.ts`) |
| Loading | ✅ SheetJS + ExcelJS load on demand (prefetched on Upload / Review): the first download is ~580 KB instead of 1.9 MB |
| Tests | ✅ `npm test` (node:test via tsx) |

## What to do next (priority order)

1. Run `supabase/migrations/2026-12-14-reopen-invoices.sql` in the Supabase
   SQL editor, then generate and re-open one real invoice on the live site.
2. Get answers to the open items above.
3. `npm run local-run -- <sj50.xls> [more.xls] --ref <manual.xls>` on the
   next real shipment to diff before Accounts switches over.
4. Buyer's order no. per lot, once Accounts says which Swan column (open item 3d).

## Conventions

- Pure functions in `src/lib/*.ts`, DOM-free.
- Supabase calls live only in `src/storage/*.ts`.
- UI components in `src/components/*.tsx`.
- Money and weights are `decimal.js` — only convert to `number` at the
  Excel cell boundary.
- Toasts (`useToast`) for user-facing errors; never `alert()`.
- RLS policies gate writes. Do not bypass with the service-role key in
  the client — that key never leaves Supabase.
- Mobile-first: new tables use the `.table-wrap.cards` pattern with
  `data-label` attributes on every `<td>`.
- Keyboard shortcut: Ctrl/Cmd+Enter advances the current wizard step.
- Design: colours, radii and shadows are CSS tokens on `:root` in
  `styles/index.css` — use them, don't hard-code hex. Build screens from the
  `components/ui.tsx` primitives; icons come from `lucide-react` (no emoji).
  Inter is self-hosted via `@fontsource-variable/inter` (the CSP only allows
  `font-src 'self'`). Money/weights shown with `fmtUsd` / `fmtInr` / `fmtNum`
  (tabular figures).
- Any change to `src/lib/*` or the generator: run `npm test` (reconciles
  against the real EXP535 / EXP546 workbooks).
- `tsconfig.json` has `noEmit` — never let `tsc` write `.js` next to the
  sources: Vite resolves `.js` before `.tsx`, so stale compiled files
  silently shadow the real code (this happened once; `.gitignore` hid it).

## Running locally

```bash
npm install
cp .env.example .env     # fill VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
npm run dev              # http://127.0.0.1:5173
npm run build            # typecheck + production bundle
npm test                 # node:test suite (needs the sample folders next to the repo)
npm run typecheck        # app + scripts/tests
npm run local-run -- <sj50.xls> [more.xls] [--ref <manual.xls> --ref-gross] [--out file.xlsx]
```

## Supabase credentials to get

1. Supabase dashboard → Project Settings → API
2. Copy **Project URL** and **anon public** key
3. Paste into `.env`:
   ```
   VITE_SUPABASE_URL=https://xxxxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJhbGciOi...
   ```
4. Never copy the `service_role` key.

## Deploy pipeline

- `main` → Netlify autodeploys.
- Env vars live in Netlify → Site settings → Environment variables:
  `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
  `VITE_BUCKET_RAW_SJ50`, `VITE_BUCKET_VENDOR_SDJJB`,
  `VITE_BUCKET_GENERATED`.
- `netlify.toml` sets SPA fallback + CSP.
- **`/sb/*` → Supabase.** Some networks block `*.supabase.co`; sign-in there
  says "Failed to fetch" (a second device, Dec 2026). The build writes
  `dist/_redirects` with `/sb/*  <VITE_SUPABASE_URL>/:splat  200!` (vite.config.ts;
  Vite's dev server proxies /sb the same way). `src/supabase.ts` probes
  `/auth/v1/health` on the first call of each page load (not remembered
  across reloads): directly if Supabase answers, else every request — and
  signed download links — go through `/sb` (`src/lib/supabaseRoute.ts`).
  If a direct request later fails with "Failed to fetch" (the device moved
  to a blocking network — it happened again on 14 Dec 2026), it probes again,
  switches to `/sb`, and re-sends the request when that is safe (reads,
  sign-in / token refresh; never a write). Sign-in shows "Can't reach the
  sign-in server" for network errors instead of "Failed to fetch".
  Normal networks are unchanged.

## Testing against real data

Sample files live on the user's PC at:

```
C:\External Projects\Jwy Export Invoices\
├── Raw Data Sheet From Jwy\              SJ-50 per-shipment files
├── Previous Export Invoices Reference\   real master-details workbooks
└── HSN Code, Wastage and value addition Norms.pdf
```

Also attached to the related claude.ai Project ("Jwy Export Invoices") —
19 files including 9 sample invoices across markets S / B / UK.

## Pointers to deeper docs

- Business workflow + formulas → `docs/01-workflow-analysis.md`
- Gap matrix + path choices → `docs/02-gaps-and-build-spec.md`
- This session's handoff → `docs/03-handoff-2026-11-23.md`
- Supabase docs: https://supabase.com/docs/reference/javascript
- ExcelJS docs: https://github.com/exceljs/exceljs
- SheetJS docs: https://docs.sheetjs.com
