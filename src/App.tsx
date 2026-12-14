/** Top-level app: auth gate, sidebar shell, the five-step invoice wizard, invoices list and settings. */
import { useCallback, useEffect, useMemo, useState } from "react";
import Decimal from "decimal.js";
import { ArrowLeft, ArrowRight, Calculator, Database, FileSearch, FileSpreadsheet, FolderOpen, History, RotateCcw, ShieldCheck } from "lucide-react";

import { isNetworkError, supabase } from "./supabase";
import type { AppSettings, Buyer, DiamondDetail, GoldDrawdown, HsnEntry, JewelleryType, Lot, MainWsRow, PerInvoiceInputs, Piece, ValidationReport } from "./types";
import { loadAppSettings, loadHsnTable, loadLaborRates } from "./storage/settings";
import { fetchAllBanks, fetchAllBuyers, fetchBank, fetchBuyer, lookupStone } from "./storage/lookups";
import { suggestBuyer, type MainWsSummary } from "./lib/mainws";
import { applyMainFile, isFeed } from "./lib/mainfeed";
import { applyStoneMemo, type StoneMemoSummary } from "./lib/stonememo";
import { groupPiecesIntoLots } from "./lib/grouping";
import {
  addonToReachFloor, computeLotTotals, defaultBaseGoldRate, grandTotalCf, grandTotalInr, pureGoldUsedGm, valueAdditionFloor,
  withGrossRounded, DEFAULT_BASE_GOLD_LOCK_RATIO,
} from "./lib/calculations";
import { isBlocked, runAll } from "./lib/validators";
import { loadGoldLedger, loadInvoice, saveInvoice } from "./storage/invoices";
import { restoreInvoice } from "./components/steps/reopen";
import { Dashboard } from "./components/Dashboard";
import { Settings } from "./components/Settings";
import { Sidebar, Stepper, type StepView, type View } from "./components/Shell";
import { ToastProvider, useErrorToast, useToast } from "./components/Toast";
import { ActionBar, BrandMark, Card, ConfirmDialog, Field, Kbd, Spinner, Stat, fmtUsd, plural } from "./components/ui";
import { UploadStep, MAX_FILE_BYTES, MAX_MAIN_BYTES } from "./components/steps/UploadStep";
import { PiecesStep, type DiamondPatch } from "./components/steps/PiecesStep";
import { DetailsStep } from "./components/steps/DetailsStep";
import { ReviewStep, type Ledger } from "./components/steps/ReviewStep";
import { GenerateStep, type GenerateResult } from "./components/steps/GenerateStep";
import {
  STEPS, dec, initialForm, isNum, lotSettingsFromForm, marketSuffix, missingRates, missingWeight, validateForm,
  type FormErrors, type FormState, type Step,
} from "./components/steps/form";

const NO_ERRORS: FormErrors = {};

// The Excel code — SheetJS to read the files, ExcelJS to write the workbook —
// is about 1.5 MB of the app. It loads when it is first needed (and is fetched
// ahead in the background on the step that uses it), so sign-in and the
// invoices list open quickly, even on a slow mobile connection.
const excelReaders = () => Promise.all([import("./parsers/sj50"), import("./parsers/mainws"), import("./parsers/stonememo")])
  .then(([sj50, mainws, stonememo]) => ({ ...sj50, ...mainws, ...stonememo }));
const excelWriter = () => import("./generators/xlsx");

const STEP_SUB: Record<Step, string> = {
  upload: "Start with the packing list from Swan — the Main File's Invoice Feed fills certificates, the stone memo fills the USD/ct rates.",
  pieces: "Choose the pieces for this invoice and price each stone row. Fields save when you leave them.",
  details: "Everything the packing list doesn't carry. Fields marked * are required.",
  review: "Check the totals and the validation before generating.",
  generate: "Create the workbook and save the invoice.",
};

export function App() {
  return (
    <ToastProvider>
      <AppInner />
    </ToastProvider>
  );
}

interface SessionUser { email?: string; app_metadata?: { role?: string } }

function AppInner() {
  const toast = useToast();
  const errToast = useErrorToast();

  // ── auth ──
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [signInBusy, setSignInBusy] = useState(false);
  const envMissing = !import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY
    || /your-project|your-anon/i.test(`${import.meta.env.VITE_SUPABASE_URL}${import.meta.env.VITE_SUPABASE_ANON_KEY}`);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser((data.session?.user as SessionUser | undefined) ?? null);
      setAuthLoading(false);
    }).catch(() => setAuthLoading(false));
    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      setUser((session?.user as SessionUser | undefined) ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setSignInBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword });
    setSignInBusy(false);
    if (!error) return;
    if (isNetworkError(error)) {
      toast.error("Can't reach the sign-in server", "This network didn't let the app through. Check the internet connection, reload the page and try again — your account is fine.");
    } else {
      toast.error("Sign-in failed", error.message);
    }
  }
  const role = user?.app_metadata?.role ?? "viewer";
  const canEdit = role === "accounts" || role === "admin";

  // ── config ──
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [hsnTable, setHsnTable] = useState<Record<JewelleryType, HsnEntry> | null>(null);
  const [laborRates, setLaborRates] = useState<Record<string, number>>({});
  const [configLoading, setConfigLoading] = useState(false);
  const [configVersion, setConfigVersion] = useState(0);

  useEffect(() => {
    if (!user) return;
    setConfigLoading(true);
    Promise.all([loadAppSettings(), loadHsnTable(), loadLaborRates()])
      .then(([s, h, l]) => { setSettings(s); setHsnTable(h); setLaborRates(l); })
      .catch((e) => errToast(e, "Settings failed to load"))
      .finally(() => setConfigLoading(false));
  }, [user, errToast, configVersion]);

  // ── navigation + flow state ──
  const [view, setView] = useState<View>("invoices");
  const [step, setStep] = useState<Step>("upload");
  const [packFiles, setPackFiles] = useState<File[]>([]);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<FormState>(initialForm);
  const [showErrors, setShowErrors] = useState(false);   // after a failed preview, errors update live
  const [lots, setLots] = useState<Lot[]>([]);
  const [totals, setTotals] = useState<{ usd: Decimal; inr: Decimal } | null>(null);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [parseBusy, setParseBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [generateBusy, setGenerateBusy] = useState(false);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [pieceVersion, setPieceVersion] = useState(0);   // bump to re-seed uncontrolled inputs
  const [confirmReset, setConfirmReset] = useState(false);
  /** A saved invoice to open once the clerk agrees to drop the one in progress. */
  const [confirmOpen, setConfirmOpen] = useState<{ id: string; exp_number: string } | null>(null);
  const [openBusy, setOpenBusy] = useState(false);
  // Main File "Main WS" tab (optional): certificates, centre-stone grades, ship-to.
  const [mainFile, setMainFileState] = useState<File | null>(null);
  const [mainRows, setMainRows] = useState<{ file: File; rows: MainWsRow[] } | null>(null);
  const [mainSummary, setMainSummary] = useState<MainWsSummary | null>(null);
  const [mainBusy, setMainBusy] = useState(false);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  // Stone memo-return reports (AR….xlsx, optional): USD/ct, grade, certificate, CVD per stone row.
  const [memoFiles, setMemoFilesState] = useState<File[]>([]);
  const [memoSummary, setMemoSummary] = useState<StoneMemoSummary | null>(null);
  const [memoBusy, setMemoBusy] = useState(false);

  const included = useMemo(() => pieces.filter((p) => !excluded.has(p.stock_no)), [pieces, excluded]);
  const buyerHint = useMemo(() => (buyers.length ? suggestBuyer(included, buyers) : null), [included, buyers]);
  const ratesMissing = useMemo(() => included.reduce((a, p) => a + missingRates(p), 0), [included]);
  const weightsMissing = useMemo(() => included.filter(missingWeight).length, [included]);
  // The lots as they stand, for the per-lot settings on the Details step (no totals yet).
  const lotSettings = useMemo(() => lotSettingsFromForm(form.lots), [form.lots]);
  const draftLots = useMemo(() => {
    if (!settings || !hsnTable) return [];
    try { return groupPiecesIntoLots(included, hsnTable, new Decimal(settings.default_wastage_pct), null, lotSettings); }
    catch { return []; }
  }, [included, settings, hsnTable, lotSettings]);
  // Base-lock rate: typed value, else gold rate × ratio (EXP535 139.395, EXP615 135.176).
  const lockRatio = settings?.base_gold_lock_ratio ?? DEFAULT_BASE_GOLD_LOCK_RATIO;
  const autoBaseRate = isNum(form.gold_rate_usd_per_troy_oz) ? defaultBaseGoldRate(new Decimal(form.gold_rate_usd_per_troy_oz), lockRatio) : null;
  const baseRate: Decimal | null = isNum(form.base_gold_rate_usd_per_gm) ? new Decimal(form.base_gold_rate_usd_per_gm) : autoBaseRate;
  const liveFormErrors = useMemo(() => validateForm(form), [form]);
  const tooBig = packFiles.some((f) => f.size > MAX_FILE_BYTES);

  const go = useCallback((s: Step) => { setView("wizard"); setStep(s); }, []);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [view, step]);
  // Fetch the Excel code in the background on the step that will need it.
  useEffect(() => {
    if (view !== "wizard") return;
    if (step === "upload" || step === "pieces") excelReaders().catch(() => { /* retried when used */ });
    if (step === "review" || step === "generate") excelWriter().catch(() => { /* retried when used */ });
  }, [view, step]);

  // Any edit after a preview invalidates it
  const invalidate = useCallback(() => { setReport(null); setLots([]); setTotals(null); setResult(null); }, []);

  function setMainFile(f: File | null) {
    setMainFileState(f);
    setMainSummary(null);
  }
  function setMemoFiles(f: File[]) {
    setMemoFilesState(f);
    setMemoSummary(null);
  }

  /** Price the stone rows from the stone memo: only empty cells, typed rates stay. */
  async function fillFromMemo(ps: Piece[], files: File[]): Promise<Piece[]> {
    const { parseStoneMemo } = await excelReaders();
    const lines = (await Promise.all(files.map((f) => parseStoneMemo(f, f.name)))).flat();
    const { pieces: priced, summary } = applyStoneMemo(ps, lines);
    setMemoSummary(summary);
    const withStones = ps.filter((p) => p.diamonds.length).length;
    // One toast; the Pieces step lists the pieces it couldn't price and the memo's other jobs.
    toast.success("Stone memo matched",
      `${summary.matched} of ${plural(withStones, "piece")} with stones priced · ${plural(summary.rates, "rate")} and ${plural(summary.certificates, "certificate")} filled`
      + (summary.unmatched.length ? ` · ${summary.unmatched.length} not on the memo.` : "."));
    return priced;
  }

  /** Main WS rows for the chosen file (parsed once per file). */
  async function loadMainRows(file: File): Promise<MainWsRow[]> {
    if (mainRows?.file === file) return mainRows.rows;
    if (file.size > MAX_MAIN_BYTES) throw new Error(`${file.name} is over 60 MB. Download just the Main WS tab as .csv instead.`);
    const { parseMainWs } = await excelReaders();
    const rows = await parseMainWs(file, file.name);
    setMainRows({ file, rows });
    return rows;
  }

  /** Apply the Main File: fill empty certificate / grade cells, add Invoice Feed
   *  pieces the packing list lacks (unticked), and pick the buyer when every
   *  piece ships to one account. */
  async function fillFromMain(ps: Piece[], file: File): Promise<{ pieces: Piece[]; off: string[] }> {
    const rows = await loadMainRows(file);
    if (!ps.length && !isFeed(rows)) {
      throw new Error(`${file.name} is the whole Main WS tab, not one shipment. Add Swan's packing list, or build this shipment's `
        + "Invoice Feed in the Main File (Invoice Feed → Open sidebar) and drop that instead.");
    }
    const { pieces: filled, offByDefault, summary } = applyMainFile(ps, rows);
    setMainSummary(summary);
    const bs = buyers.length ? buyers : await fetchAllBuyers().catch(() => [] as Buyer[]);
    if (!buyers.length) setBuyers(bs);
    const hint = suggestBuyer(filled.filter((p) => !offByDefault.includes(p.stock_no)), bs);
    if (hint?.unanimous && hint.buyer) {
      const id = hint.buyer.id;
      setForm((f) => (f.buyer_id ? f : { ...f, buyer_id: id }));
    }
    const fed = summary.feed;
    if (fed && !fed.withPackingList) {
      toast.success("Invoice Feed read", `${plural(fed.added, "piece")} from the Main File · ${plural(summary.certificates, "certificate")} filled. Type each gross weight and the rates.`);
    } else {
      toast.success("Main File matched",
        `${summary.matched} of ${plural(ps.filter((p) => !p.from_main_file).length, "piece")} found · ${plural(summary.certificates, "certificate")} and ${plural(summary.grades, "grade")} filled.`);
      if (fed?.added) toast.info("Extra pieces in the feed", `${plural(fed.added, "piece")} in the Invoice Feed ${fed.added === 1 ? "isn't" : "aren't"} on the packing list — added unticked at the end of the Pieces step.`);
    }
    if (fed?.skipped.length) toast.info("Not added from the feed", fed.skipped.slice(0, 3).join(" ") + (fed.skipped.length > 3 ? ` (+${fed.skipped.length - 3} more)` : ""));
    return { pieces: filled, off: offByDefault };
  }

  async function onParse() {
    if ((!packFiles.length && !mainFile) || tooBig) return;
    setParseBusy(true);
    try {
      // An AR… stone memo dropped in the packing-list box belongs to the stone memo.
      let packs = packFiles;
      let memos = memoFiles;
      if (packFiles.length) {
        const { isStoneMemo } = await excelReaders();
        const isMemo = await Promise.all(packFiles.map((f) => isStoneMemo(f)));
        if (isMemo.some(Boolean)) {
          packs = packFiles.filter((_, i) => !isMemo[i]);
          const byName = new Map(memoFiles.map((f) => [f.name, f]));
          packFiles.filter((_, i) => isMemo[i]).forEach((f) => byName.set(f.name, f));
          memos = [...byName.values()];
          setPackFiles(packs); setMemoFiles(memos);
          toast.info("Stone memo found", `${plural(memos.length, "file")} moved to the Stone memo box.`);
        }
      }
      if (!packs.length && !mainFile) throw new Error("Those files are stone memos — add Swan's packing list (or the Invoice Feed) too.");
      let parsed: Piece[] = [];
      if (packs.length) {
        const { parsePackingLists } = await excelReaders();
        const res = await parsePackingLists(packs.map((f) => ({ file: f, name: f.name })));
        parsed = res.pieces;
        toast.success("Packing list read", `${plural(parsed.length, "piece")} from ${plural(packs.length, "file")}.`);
        if (res.duplicates.length) toast.info("Duplicates skipped", `${plural(res.duplicates.length, "stock no.", "stock nos.")} appeared twice: ${res.duplicates.slice(0, 5).join(", ")}${res.duplicates.length > 5 ? "…" : ""}`);
      }
      let ps = parsed;
      let off: string[] = [];
      if (mainFile) {
        try { ({ pieces: ps, off } = await fillFromMain(parsed, mainFile)); }
        catch (e) {
          if (!packs.length) throw e;   // the feed was the only input
          setMainSummary(null); errToast(e, "Couldn't read the Main File — carrying on without it");
        }
      }
      if (!ps.length) throw new Error("No pieces could be built from the files — see the notes above.");
      if (memos.length) {
        try { ps = await fillFromMemo(ps, memos); }
        catch (e) { setMemoSummary(null); errToast(e, "Couldn't read the stone memo — carrying on without it"); }
      }
      setPieces(ps); setExcluded(new Set(off)); invalidate(); setPieceVersion((v) => v + 1);
      const noLabour = ps.filter((p) => !p.labour_rate_inr_per_gm && !off.includes(p.stock_no)).length;
      if (noLabour) {
        toast.info("Labour from Settings", packs.length
          ? `${plural(noLabour, "piece")} had no Labour value on the sheet — the Settings rate for its KT is used.`
          : "The Main File has no labour rate — the Settings rate for each KT is used. Type a rate on a piece to change it.");
      }
      go("pieces");
    } catch (e) {
      errToast(e, "Couldn't read the file");
    } finally {
      setParseBusy(false);
    }
  }

  /** Main File added after the packing list was read: fill without re-reading (keeps typed rates). */
  async function onApplyMain() {
    if (!mainFile || !pieces.length) return;
    setMainBusy(true);
    try {
      const { pieces: filled, off } = await fillFromMain(pieces, mainFile);
      setPieces(filled); invalidate(); setPieceVersion((v) => v + 1);
      if (off.length) setExcluded((prev) => new Set([...prev, ...off]));
      go("pieces");
    } catch (e) {
      errToast(e, "Couldn't read the Main File");
    } finally {
      setMainBusy(false);
    }
  }

  /** Stone memo added after the pieces were read: price them without re-reading (keeps typed rates). */
  async function onApplyMemo() {
    if (!memoFiles.length || !pieces.length) return;
    setMemoBusy(true);
    try {
      const priced = await fillFromMemo(pieces, memoFiles);
      setPieces(priced); invalidate(); setPieceVersion((v) => v + 1);
      go("pieces");
    } catch (e) {
      errToast(e, "Couldn't read the stone memo");
    } finally {
      setMemoBusy(false);
    }
  }

  // ── piece edits ──
  function patchPiece(stock: string, f: (p: Piece) => Piece) {
    setPieces((prev) => prev.map((p) => (p.stock_no === stock ? f(p) : p)));
    invalidate();
  }
  function updateDiamond(stock: string, idx: number, patch: DiamondPatch) {
    patchPiece(stock, (p) => {
      const ds = p.diamonds.map((d, i) => {
        if (i !== idx) return d;
        const n: DiamondDetail = { ...d };
        if (patch.shape !== undefined) n.shape = patch.shape.trim().toUpperCase() || d.shape;
        if (patch.pcs !== undefined) n.pcs = Math.max(0, Math.trunc(Number(patch.pcs) || 0));
        if (patch.cts !== undefined) n.cts = isNum(patch.cts) ? new Decimal(patch.cts) : new Decimal(0);
        if (patch.certificate_no !== undefined) n.certificate_no = patch.certificate_no.trim() || null;
        if (patch.origin !== undefined) n.origin = patch.origin.trim() || null;
        if (patch.color_clarity !== undefined) n.color_clarity = patch.color_clarity.trim() || null;
        if (patch.rate_usd_per_ct !== undefined) {
          n.rate_usd_per_ct = isNum(patch.rate_usd_per_ct) ? new Decimal(patch.rate_usd_per_ct) : null;
          // A rate the clerk changed is no longer the memo's.
          if (!n.rate_usd_per_ct || !d.rate_usd_per_ct || !n.rate_usd_per_ct.eq(d.rate_usd_per_ct)) n.memo_ref = null;
        }
        return n;
      });
      return { ...p, diamonds: ds };
    });
  }
  function splitDiamond(stock: string, idx: number) {
    patchPiece(stock, (p) => {
      const d = p.diamonds[idx];
      const copy: DiamondDetail = { shape: d.shape, pcs: 0, cts: new Decimal(0), origin: d.origin, color_clarity: d.color_clarity, rate_usd_per_ct: null, certificate_no: null };
      return { ...p, diamonds: [...p.diamonds.slice(0, idx + 1), copy, ...p.diamonds.slice(idx + 1)] };
    });
  }
  function removeDiamond(stock: string, idx: number) {
    patchPiece(stock, (p) => ({ ...p, diamonds: p.diamonds.filter((_, i) => i !== idx) }));
  }
  async function onCertBlur(stock: string, idx: number, cert: string) {
    updateDiamond(stock, idx, { certificate_no: cert });
    if (!cert.trim()) return;
    try {
      const hit = await lookupStone(cert);
      if (!hit) return;
      patchPiece(stock, (p) => ({
        ...p,
        diamonds: p.diamonds.map((d, i) => i !== idx ? d : {
          ...d,
          origin: d.origin || hit.lab_origin,
          color_clarity: d.color_clarity || hit.color_clarity,
          rate_usd_per_ct: d.rate_usd_per_ct ?? hit.last_rate_usd_per_ct,
        }),
      }));
      setPieceVersion((v) => v + 1);
      toast.info("Filled from the stones register", `${hit.certificate_no}: ${[hit.lab_origin, hit.color_clarity, hit.last_rate_usd_per_ct ? `$${hit.last_rate_usd_per_ct}/ct` : null].filter(Boolean).join(" · ")}`);
    } catch (e) {
      console.warn("stones_register lookup failed", e);
    }
  }
  function updatePieceTuning(stock: string, patch: { base_gold_lock_usd?: string; fixed_addon_usd?: string }) {
    patchPiece(stock, (p) => {
      const d = (v?: string) => (v === undefined ? undefined : isNum(v) ? new Decimal(v) : null);
      const base = d(patch.base_gold_lock_usd);
      const addon = d(patch.fixed_addon_usd);
      return {
        ...p,
        base_gold_lock_usd: base === undefined ? p.base_gold_lock_usd : base,
        fixed_addon_usd: addon === undefined ? p.fixed_addon_usd : addon,
      };
    });
  }
  /** Weights / labour typed for a piece built from the Main File. Blank net = gross − stones ÷ 5. */
  function updatePieceWeights(stock: string, patch: { gross_wt?: string; net_wt?: string; labour?: string }) {
    const pos = (v: string) => (isNum(v) && Number(v) > 0 ? new Decimal(v.trim()) : null);
    patchPiece(stock, (p) => ({
      ...p,
      gross_wt: patch.gross_wt === undefined ? p.gross_wt : pos(patch.gross_wt) ?? new Decimal(0),
      net_wt_raw: patch.net_wt === undefined ? p.net_wt_raw : pos(patch.net_wt),
      labour_rate_inr_per_gm: patch.labour === undefined ? p.labour_rate_inr_per_gm : pos(patch.labour),
    }));
  }
  function toggleInclude(stock: string, on: boolean) {
    setExcluded((prev) => { const n = new Set(prev); if (on) n.delete(stock); else n.add(stock); return n; });
    invalidate();
  }
  function setAllIncluded(on: boolean, filter?: (p: Piece) => boolean) {
    setExcluded((prev) => {
      const n = new Set(prev);
      for (const p of pieces) if (!filter || filter(p)) { if (on) n.delete(p.stock_no); else n.add(p.stock_no); }
      return n;
    });
    invalidate();
  }

  function inputsFromForm(f: FormState): PerInvoiceInputs {
    const fx = dec(f.inr_usd_rate);
    return {
      invoice_number: f.invoice_number.trim().toUpperCase(),
      invoice_date: f.invoice_date,
      buyer_id: f.buyer_id!, bank_id: f.bank_id!,
      pre_carriage_id: f.pre_carriage_id ?? undefined,
      flight_mode_id: f.flight_mode_id ?? undefined,
      port_of_loading_id: f.port_of_loading_id ?? undefined,
      terms_id: f.terms_id ?? undefined,
      preferential_agreement_id: f.preferential_agreement_id ?? undefined,
      pre_carriage_text: f.pre_carriage_text || undefined,
      flight_mode_text: f.flight_mode_text || undefined,
      port_of_loading_text: f.port_of_loading_text || undefined,
      terms_text: f.terms_text || undefined,
      preferential_agreement_text: f.preferential_agreement_text || undefined,
      buyer_order_no: f.buyer_order_no.trim() || null,
      buyer_order_date: f.buyer_order_date || null,
      gold_rate_usd_per_troy_oz: dec(f.gold_rate_usd_per_troy_oz),
      gold_purity: dec(f.gold_purity, 0.999),
      gold_purchase_party: f.gold_purchase_party.trim(),
      gold_purchase_invoice_no: f.gold_purchase_invoice_no.trim(),
      gold_purchase_date: f.gold_purchase_date,
      gold_opening_stock_gm: isNum(f.gold_opening_stock_gm) ? new Decimal(f.gold_opening_stock_gm) : null,
      inr_usd_rate: fx,
      labour_inr_usd_rate: isNum(f.labour_inr_usd_rate) ? new Decimal(f.labour_inr_usd_rate) : fx,
      round_base_lock_2dp: f.round_base_lock_2dp,
      base_gold_rate_usd_per_gm: baseRate ?? new Decimal(0),
      package_gross_wt_kg: dec(f.package_gross_wt_kg),
      container_number: parseInt(f.container_number, 10) || 1,
      wastage_pct_override: isNum(f.wastage_pct_override) ? new Decimal(f.wastage_pct_override) : null,
      discount_usd: dec(f.discount_usd),
      freight_usd: dec(f.freight_usd),
      insurance_usd: dec(f.insurance_usd),
      commission_usd: dec(f.commission_usd),
    };
  }

  /** Totals + checks. `next` = pieces just changed (the add-on fix), before state catches up. */
  async function doPreview(next?: Piece[]) {
    const incl = next ? next.filter((p) => !excluded.has(p.stock_no)) : included;
    if (!settings || !hsnTable) { toast.warn("Settings are still loading", "Try again in a moment."); return; }
    if (!incl.length) { toast.warn("No pieces selected", "Include at least one piece on the Pieces step."); return; }
    const errs = validateForm(form);
    setShowErrors(Object.keys(errs).length > 0);
    if (Object.keys(errs).length) {
      toast.warn("Some details are missing", `${plural(Object.keys(errs).length, "field")} need attention.`);
      go("details"); window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setPreviewBusy(true);
    setResult(null);   // a fresh preview re-arms Generate (re-generating replaces the earlier save)
    try {
      const inputs = inputsFromForm(form);
      // Unselected terms / agreement print the buyer's defaults — validate what will print.
      const buyer = await fetchBuyer(inputs.buyer_id).catch(() => null);
      if (buyer && !inputs.preferential_agreement_text && buyer.default_preferential_agreement) {
        inputs.preferential_agreement_text = buyer.default_preferential_agreement;
      }
      const prepared = withGrossRounded(incl, form.round_gross_2dp);
      const grouped = groupPiecesIntoLots(prepared, hsnTable, new Decimal(settings.default_wastage_pct), inputs.wastage_pct_override, lotSettings);
      for (const lot of grouped) {
        computeLotTotals({
          lot,
          gold_rate_usd_per_troy_oz: inputs.gold_rate_usd_per_troy_oz,
          gold_purity: inputs.gold_purity,
          labour_inr_usd_rate: inputs.labour_inr_usd_rate,
          base_gold_rate_usd_per_gm: inputs.base_gold_rate_usd_per_gm,
          kt_touch: settings.kt_touch,
          labor_rates: laborRates,
          fixed_addon_usd: new Decimal(settings.mfg_fixed_addon_usd),
          round_base_lock_2dp: form.round_base_lock_2dp,
        });
      }
      const usd = grandTotalCf({
        lots: grouped, discount: inputs.discount_usd, freight: inputs.freight_usd,
        insurance: inputs.insurance_usd, commission: inputs.commission_usd,
      });
      const inr = grandTotalInr(usd, inputs.inr_usd_rate);
      const used = grouped.reduce((a, l) => a.add(pureGoldUsedGm(l, inputs.gold_purity)), new Decimal(0));

      let led: { opening_gm: number | null; drawdowns: GoldDrawdown[]; registered: boolean } | null = null;
      try { led = await loadGoldLedger(inputs); } catch (e) { console.warn("gold ledger load failed", e); }
      setLedger(led ? { ...led, used } : null);
      const before = led?.opening_gm != null
        ? new Decimal(led.opening_gm).sub(led.drawdowns.reduce((a, d) => a + d.quantity_gm, 0)) : null;

      setLots(grouped);
      setTotals({ usd, inr });
      const rep = runAll({
        pieces: prepared, lots: grouped, inputs, hsnTable,
        defaultWastagePct: new Decimal(settings.default_wastage_pct), settings,
        goldBalanceBeforeGm: before, goldUsedGm: used,
      });
      setReport(rep);
      if (isBlocked(rep)) {
        toast.error("Generation is blocked", `${plural(rep.findings.filter((f) => f.severity === "hard" && !f.passed).length, "check")} failed — see Review.`);
      } else {
        toast.success("Totals ready", `C&F ${fmtUsd(usd)}`);
      }
      go("review");
    } catch (e) {
      errToast(e, "Couldn't calculate the totals");
    } finally {
      setPreviewBusy(false);
    }
  }

  /** Review's one-click fix for a lot under 7 % value addition: raise every piece's
   *  MFG add-on (AZ) in that lot by the smallest whole cent that gets it there. */
  async function raiseLotAddon(lotNo: number) {
    const lot = lots.find((l) => l.lot_no === lotNo);
    if (!lot?.totals || !hsnTable || !settings) return;
    const floor = valueAdditionFloor(hsnTable[lot.jewellery_type]);
    const delta = addonToReachFloor(lot.totals, lot.pieces.length, floor);
    if (!delta.gt(0)) return;
    const inLot = new Set(lot.pieces.map((p) => p.stock_no));
    const base = new Decimal(settings.mfg_fixed_addon_usd);
    const next = pieces.map((p) => (inLot.has(p.stock_no) ? { ...p, fixed_addon_usd: (p.fixed_addon_usd ?? base).add(delta) } : p));
    setPieces(next); setPieceVersion((v) => v + 1);
    toast.success(`Lot ${lotNo} add-on raised`, `+${fmtUsd(delta)} on each of its ${plural(lot.pieces.length, "piece")}, to reach ${floor.mul(100).toFixed(2)} % value addition.`);
    await doPreview(next);
  }

  async function doGenerate() {
    if (!settings || !hsnTable || !lots.length || !totals || !form.buyer_id || !form.bank_id) return;
    setGenerateBusy(true);
    try {
      const inputs = inputsFromForm(form);
      const [buyer, bank, buyers, banks] = await Promise.all([
        fetchBuyer(form.buyer_id), fetchBank(form.bank_id),
        fetchAllBuyers().catch(() => []), fetchAllBanks().catch(() => []),
      ]);
      if (ledger?.opening_gm != null && !inputs.gold_opening_stock_gm) inputs.gold_opening_stock_gm = new Decimal(ledger.opening_gm);
      const { generateXlsx } = await excelWriter();
      const blob = await generateXlsx({
        settings, buyer, bank, buyers, banks, inputs,
        lots, totals_usd: totals.usd, totals_inr: totals.inr,
        drawdowns: ledger?.drawdowns ?? [],
      });
      const safeInv = inputs.invoice_number.replace(/[^A-Za-z0-9]+/g, "-");
      const market = marketSuffix(buyer.city, buyer.country);
      const genName = `INVOICE NO. ${safeInv}${market ? ` (${market})` : ""} MASTER DETAILS.xlsx`;

      const saved = await saveInvoice({
        inputs, lots, totals_usd: totals.usd, totals_inr: totals.inr,
        rawFiles: packFiles.map((f) => ({ file: f, name: f.name })),
        generatedBlob: blob, generatedFileName: genName,
        goldUsedGm: ledger?.used ?? null,
      });
      setResult({ invoice_id: saved.invoice_id, replaced: saved.replaced, fileName: genName, blob });

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = genName; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      toast.success(saved.replaced ? "Invoice re-generated" : "Invoice generated", genName);
    } catch (e) {
      errToast(e, "Generation failed");
    } finally {
      setGenerateBusy(false);
    }
  }

  /** Invoices → Open: put a saved invoice back in the wizard to change and generate again. */
  function requestOpen(row: { id: string; exp_number: string }) {
    if (pieces.length && !result) setConfirmOpen(row);
    else void openSaved(row);
  }
  async function openSaved(row: { id: string; exp_number: string }) {
    if (!settings || !hsnTable) { toast.warn("Settings are still loading", "Try again in a moment."); return; }
    setOpenBusy(true);
    try {
      const saved = await loadInvoice(row.id);
      if (!saved.pieces.length) throw new Error(`${row.exp_number} has no pieces stored, so it can't be opened.`);
      const { form: f, pieces: ps, status } = restoreInvoice(saved, { settings, hsnTable, laborRates, lockRatio });
      setPieces(ps); setExcluded(new Set()); setPackFiles([]); setMemoFiles([]);
      setMainSummary(null); setMemoSummary(null);
      setForm(f); setShowErrors(false); setLedger(null);
      setLots([]); setTotals(null); setReport(null); setResult(null);
      setPieceVersion((v) => v + 1);
      setConfirmOpen(null);
      go("pieces");
      toast.success(`Opened ${row.exp_number}`, `${plural(ps.length, "piece")} and the details as saved. Change what you need, then generate again — it replaces the saved invoice.`);
      if (status === "shipped") toast.info("Marked shipped", "It can be checked and previewed, but not generated again while it is marked shipped.");
    } catch (e) {
      errToast(e, `Couldn't open ${row.exp_number}`);
    } finally {
      setOpenBusy(false);
    }
  }

  function startNew() {
    setPieces([]); setExcluded(new Set()); setPackFiles([]);
    setMainSummary(null);   // the Main File stays picked — it serves the next shipment too
    setMemoFiles([]);
    setForm(initialForm());
    setShowErrors(false); setLedger(null);
    setLots([]); setTotals(null); setReport(null); setResult(null);
    setConfirmReset(false);
    go("upload");
  }

  // ── step availability + labels ──
  const blocked = report ? isBlocked(report) : true;
  const stepViews: StepView[] = STEPS.map(({ key, label }) => {
    switch (key) {
      case "upload": return { key, label, done: pieces.length > 0, enabled: true,
        meta: pieces.length ? plural(packFiles.length || 1, "file") : "Packing list" };
      case "pieces": return { key, label, done: included.length > 0 && ratesMissing === 0 && weightsMissing === 0, enabled: pieces.length > 0,
        meta: pieces.length
          ? (weightsMissing ? `${plural(weightsMissing, "weight")} missing` : ratesMissing ? `${plural(ratesMissing, "rate")} missing` : `${included.length} of ${pieces.length}`)
          : "Rates & certs",
        warn: pieces.length > 0 && (ratesMissing > 0 || weightsMissing > 0) };
      case "details": {
        const n = Object.keys(liveFormErrors).length;
        return { key, label, done: n === 0, enabled: pieces.length > 0, meta: n ? `${n} to fill` : "Complete" };
      }
      case "review": return { key, label, done: !!report && !blocked, enabled: lots.length > 0,
        meta: totals ? fmtUsd(totals.usd) : "Totals & checks", warn: !!report && blocked };
      case "generate": return { key, label, done: !!result, enabled: !!report && !blocked,
        meta: result ? "Saved" : "Excel + save" };
    }
  });
  const stepIdx = STEPS.findIndex((s) => s.key === step);
  const prevStep = stepIdx > 0 ? STEPS[stepIdx - 1].key : null;

  // ── keyboard: Ctrl/Cmd + Enter advances ──
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!((e.ctrlKey || e.metaKey) && e.key === "Enter") || view !== "wizard") return;
      if (step === "upload" && (packFiles.length || mainFile) && !parseBusy) { e.preventDefault(); onParse(); }
      else if (step === "pieces" && included.length) { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); go("details"); }
      else if (step === "details" && !previewBusy) { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); doPreview(); }
      else if (step === "review" && report && !blocked) { e.preventDefault(); go("generate"); }
      else if (step === "generate" && !generateBusy && !result) { e.preventDefault(); doGenerate(); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ────────── blocking screens ──────────

  if (envMissing) {
    return (
      <div className="blocking">
        <Card icon={Database} title="Supabase is not configured" desc="This build has no Supabase project URL or anon key.">
          <div className="stack">
            <p>For local development, open <code>.env</code>, set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>
              {" "}(Supabase → Project Settings → API), then restart <code>npm run dev</code>.</p>
            <p>On Netlify, set the same two variables under Site settings → Environment variables and redeploy.</p>
            <p className="hint-small">Never use the <code>service_role</code> key here.</p>
          </div>
        </Card>
      </div>
    );
  }
  if (authLoading) return <div className="center-load"><Spinner /></div>;
  if (!user) {
    return (
      <div className="auth">
        <section className="auth-brand">
          <div className="brand">
            <BrandMark />
            <div><div className="brand-name">DIACROWN</div><div className="brand-sub">Export invoices</div></div>
          </div>
          <div>
            <h1>Export invoices, <em>without the retyping.</em></h1>
            <p className="lede">Turn Swan&apos;s packing list into the MASTER DETAILS workbook — invoice and customs packing list — ready for the shipping bill.</p>
          </div>
          <ul className="auth-points">
            <li><FileSpreadsheet size={18} />Reads the Packing List sheet; you add the stone rates, buyer and gold.</li>
            <li><ShieldCheck size={18} />Checks weights, wastage, value addition and HSN before anything is saved.</li>
            <li><History size={18} />Keeps every invoice, gold drawdown and certified stone for the next shipment.</li>
          </ul>
          <svg className="auth-facets" viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden>
            <path d="M30 72 66 32h68l36 40-70 104Z" /><path d="M30 72h140" /><path d="m66 32 18 40 16-40 16 40 18-40" />
            <path d="m84 72 16 104 16-104" />
          </svg>
        </section>
        <div className="auth-side">
          <div className="auth-card">
            <div className="brand auth-mark"><BrandMark size={30} /><div className="brand-name">DIACROWN</div></div>
            <h2>Sign in</h2>
            <p className="page-sub">Use your DIACROWN accounts login.</p>
            <form onSubmit={signIn}>
              <Field label="Email"><input type="email" value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} required autoComplete="username" autoFocus /></Field>
              <Field label="Password"><input type="password" value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} required autoComplete="current-password" /></Field>
              <button className="btn primary big" type="submit" disabled={signInBusy}>{signInBusy ? <><Spinner /> Signing in…</> : "Sign in"}</button>
            </form>
            <p className="hint-small" style={{ marginTop: 16 }}>No account yet? An admin adds you in Supabase with the <code>accounts</code> role.</p>
          </div>
        </div>
      </div>
    );
  }

  // ────────── wizard action bar ──────────

  const back = prevStep && (
    <button className="btn" onClick={() => go(prevStep)}><ArrowLeft size={16} /> Back</button>
  );
  const piecesStat = pieces.length > 0 && <Stat label={`of ${pieces.length} pieces on invoice`} value={included.length} />;
  const ratesStat = pieces.length > 0 && (ratesMissing
    ? <Stat tone="warn" label={ratesMissing === 1 ? "rate missing" : "rates missing"} value={ratesMissing} />
    : <Stat tone="ok" label="all rates in" value="✓" />);
  const weightsStat = weightsMissing > 0 && <Stat tone="warn" label={weightsMissing === 1 ? "weight missing" : "weights missing"} value={weightsMissing} />;

  let actionBar: React.ReactNode = null;
  if (step === "upload") {
    actionBar = (
      <ActionBar stats={packFiles.length || mainFile
        ? <Stat label={packFiles.length + memoFiles.length + (mainFile ? 1 : 0) === 1 ? "file selected" : "files selected"} value={packFiles.length + memoFiles.length + (mainFile ? 1 : 0)} />
        : <span>Pick the SDJ-JB file (or the Invoice Feed) to start</span>}>
        <button className="btn primary" disabled={(!packFiles.length && !mainFile) || parseBusy || tooBig} onClick={onParse}>
          {parseBusy ? <><Spinner /> Reading…</> : <><FileSearch size={16} /> {packFiles.length ? "Read packing list" : "Read Invoice Feed"} <Kbd /></>}
        </button>
      </ActionBar>
    );
  } else if (step === "pieces") {
    actionBar = (
      <ActionBar stats={<>{piecesStat}{weightsStat}{ratesStat}</>}>
        {back}
        <button className="btn primary" onClick={() => go("details")} disabled={!included.length}>Continue <ArrowRight size={16} /> <Kbd /></button>
      </ActionBar>
    );
  } else if (step === "details") {
    actionBar = (
      <ActionBar stats={<>{piecesStat}{ratesStat}</>}>
        {back}
        <button className="btn primary" onClick={() => doPreview()} disabled={previewBusy}>
          {previewBusy ? <><Spinner /> Calculating…</> : <><Calculator size={16} /> Preview totals <Kbd /></>}
        </button>
      </ActionBar>
    );
  } else if (step === "review") {
    actionBar = (
      <ActionBar stats={totals && <><Stat label="C&F" value={fmtUsd(totals.usd)} /><Stat label={lots.length === 1 ? "lot" : "lots"} value={lots.length} /></>}>
        {back}
        <button className="btn primary" onClick={() => go("generate")} disabled={blocked}>
          {blocked ? "Fix the problems first" : <>Continue <ArrowRight size={16} /> <Kbd /></>}
        </button>
      </ActionBar>
    );
  } else if (step === "generate" && !result) {
    actionBar = (
      <ActionBar stats={totals && <><Stat label="C&F" value={fmtUsd(totals.usd)} /><Stat label={included.length === 1 ? "piece" : "pieces"} value={included.length} /></>}>
        {back}
        <button className="btn primary" onClick={doGenerate} disabled={generateBusy}>
          {generateBusy ? <><Spinner /> Generating…</> : <><FileSpreadsheet size={16} /> Generate invoice <Kbd /></>}
        </button>
      </ActionBar>
    );
  }

  const invoiceTitle = form.invoice_number.trim().toUpperCase() || (pieces.length ? "Untitled invoice" : "New invoice");

  return (
    <div className="app">
      <Sidebar
        view={view} onNavigate={setView}
        draftMeta={pieces.length ? `${stepIdx + 1}/${STEPS.length}` : null}
        email={user.email} canEdit={canEdit} configLoading={configLoading}
        onSignOut={() => supabase.auth.signOut()}
      />
      <main className="main">
        <div className="page">
          {view === "invoices" && (
            <Dashboard canEdit={canEdit} hasDraft={pieces.length > 0} onNew={() => (pieces.length ? setView("wizard") : startNew())}
                       onOpen={requestOpen} openBusy={openBusy} />
          )}

          {view === "settings" && (
            <Settings canEdit={canEdit} onSaved={() => { setConfigVersion((v) => v + 1); invalidate(); }} />
          )}

          {view === "wizard" && (
            <>
              <div className="page-head">
                <div>
                  <h1 className="page-title">{invoiceTitle}<span className="tag">Step {stepIdx + 1} of {STEPS.length}</span></h1>
                  <p className="page-sub">{STEP_SUB[step]}</p>
                </div>
                {pieces.length > 0 && (
                  <div className="page-actions">
                    <button className="btn ghost small" onClick={() => setConfirmReset(true)}><RotateCcw size={15} /> Start over</button>
                  </div>
                )}
              </div>
              <Stepper steps={stepViews} current={step} onPick={go} />

              {step === "upload" && (
                <UploadStep files={packFiles} setFiles={setPackFiles} parsedCount={pieces.length}
                            mainFile={mainFile} setMainFile={setMainFile} mainSummary={mainSummary}
                            mainBusy={mainBusy} onApplyMain={onApplyMain}
                            memoFiles={memoFiles} setMemoFiles={setMemoFiles} memoSummary={memoSummary}
                            memoBusy={memoBusy} onApplyMemo={onApplyMemo} />
              )}
              {step === "pieces" && (
                <PiecesStep
                  pieces={pieces} excluded={excluded} version={pieceVersion} mainSummary={mainSummary} memoSummary={memoSummary}
                  settings={settings} baseRate={baseRate} laborRates={laborRates} roundAr={form.round_base_lock_2dp}
                  toggleInclude={toggleInclude} setAllIncluded={setAllIncluded}
                  updateDiamond={updateDiamond} splitDiamond={splitDiamond} removeDiamond={removeDiamond}
                  onCertBlur={onCertBlur} updatePieceTuning={updatePieceTuning} updatePieceWeights={updatePieceWeights}
                />
              )}
              {step === "details" && (
                <DetailsStep form={form} setForm={(f) => { setForm(f); invalidate(); }} errors={showErrors ? liveFormErrors : NO_ERRORS}
                             settings={settings} autoBaseRate={autoBaseRate} lockRatio={lockRatio} buyerHint={buyerHint}
                             lots={draftLots} hsnTable={hsnTable} />
              )}
              {step === "review" && <ReviewStep lots={lots} totals={totals} report={report} ledger={ledger} inrRate={form.inr_usd_rate}
                                                hsnTable={hsnTable} onRaiseAddon={raiseLotAddon} busy={previewBusy} />}
              {step === "generate" && (
                <GenerateStep result={result} canEdit={canEdit} invoiceNumber={form.invoice_number.trim().toUpperCase()}
                              onNewInvoice={startNew} onViewInvoices={() => setView("invoices")} />
              )}

              <div className="page-spacer" />
              {actionBar}
            </>
          )}
        </div>
      </main>

      <ConfirmDialog open={confirmReset} icon={RotateCcw} title="Start a new invoice?"
                     body="This clears the loaded pieces, the rates you typed and the details form. Saved invoices are not affected."
                     confirmLabel="Start over" danger onConfirm={startNew} onCancel={() => setConfirmReset(false)} />
      <ConfirmDialog open={!!confirmOpen} icon={FolderOpen} busy={openBusy} title={`Open ${confirmOpen?.exp_number ?? ""}?`}
                     body="The invoice you're working on hasn't been generated yet. Opening this one clears its pieces and details."
                     confirmLabel="Open invoice" onConfirm={() => confirmOpen && openSaved(confirmOpen)} onCancel={() => setConfirmOpen(null)} />
    </div>
  );
}
