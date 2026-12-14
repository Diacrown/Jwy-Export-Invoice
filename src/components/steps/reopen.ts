/** Re-opening a saved invoice (Invoices → Open): what storage/invoices.ts
 *  loadInvoice returned, back into the wizard's form and pieces.
 *
 *  A save stores the figures as they were used. Those that were automatic then
 *  — base lock (AR) from the base rate, the default add-on, the Settings labour
 *  rate, the HSN wastage, the base rate from the gold rate, labour FX = invoice
 *  FX — come back blank, so they follow a change of gold rate or Settings.
 *  Anything that differs from what the app would work out was typed by hand and
 *  comes back as typed. */
import Decimal from "decimal.js";
import type { AppSettings, HsnEntry, JewelleryType, Piece } from "../../types";
import type { LoadedInvoice } from "../../storage/invoices";
import { baseGoldLockUsd, defaultBaseGoldRate, laborRateFor, netWtGm, q2, touchFor } from "../../lib/calculations";
import { lotWastagePct } from "../../lib/grouping";
import { initialForm, type FormState, type LotForm } from "./form";

export interface RestoreContext {
  settings: AppSettings;
  hsnTable: Record<JewelleryType, HsnEntry>;
  laborRates: Record<string, number>;
  lockRatio: number;
}

const same = (a: Decimal | null | undefined, b: Decimal | null | undefined, tol = 0.005) =>
  !!a && !!b && a.sub(b).abs().lte(tol);
const plain = (d: Decimal) => d.toDecimalPlaces(6).toString();

export function restoreInvoice(saved: LoadedInvoice, ctx: RestoreContext): { form: FormState; pieces: Piece[]; status: string } {
  const h = saved.header;
  const text = (k: string) => (h[k] === null || h[k] === undefined ? "" : String(h[k]));
  const id = (k: string) => (h[k] ? String(h[k]) : null);
  const num = (k: string) => (h[k] === null || h[k] === undefined || h[k] === "" ? null : new Decimal(String(h[k])));
  const date = (k: string) => text(k).slice(0, 10);

  const gold = num("gold_rate_usd_per_troy_oz");
  const autoBase = gold ? defaultBaseGoldRate(gold, ctx.lockRatio) : null;
  const savedBase = num("base_gold_rate_usd_per_gm");
  const baseRate = savedBase ?? autoBase;
  const inr = num("inr_usd_rate");
  const labourFx = num("labour_inr_usd_rate");

  const defaultWastage = new Decimal(ctx.settings.default_wastage_pct);
  const lots: Record<string, LotForm> = {};
  for (const l of saved.lots) {
    const hsn = ctx.hsnTable[l.key.split("|")[1] as JewelleryType];
    const auto = hsn ? lotWastagePct(hsn, defaultWastage, null, l.made) : null;
    lots[l.key] = { mode: l.made, wastage: auto && l.wastage_pct.eq(auto) ? "" : plain(l.wastage_pct.mul(100)), labour: "" };
  }

  const form: FormState = {
    ...initialForm(),
    invoice_number: text("exp_number"),
    invoice_date: date("invoice_date"),
    buyer_id: id("buyer_id"), bank_id: id("bank_id"), terms_id: id("terms_id"), pre_carriage_id: id("pre_carriage_id"),
    flight_mode_id: id("flight_mode_id"), port_of_loading_id: id("port_of_loading_id"), preferential_agreement_id: id("preferential_agreement_id"),
    terms_text: text("terms_text"), pre_carriage_text: text("pre_carriage_text"), flight_mode_text: text("flight_mode_text"),
    port_of_loading_text: text("port_of_loading_text"), preferential_agreement_text: text("preferential_agreement_text"),
    buyer_order_no: text("buyer_order_no"), buyer_order_date: date("buyer_order_date"),
    gold_rate_usd_per_troy_oz: text("gold_rate_usd_per_troy_oz"), gold_purity: text("gold_purity") || "0.999",
    gold_purchase_party: text("gold_purchase_party"), gold_purchase_invoice_no: text("gold_purchase_invoice_no"),
    gold_purchase_date: date("gold_purchase_date"), gold_opening_stock_gm: "",   // the ledger keeps it
    inr_usd_rate: text("inr_usd_rate"),
    labour_inr_usd_rate: labourFx && !(inr && labourFx.eq(inr)) ? text("labour_inr_usd_rate") : "",
    base_gold_rate_usd_per_gm: savedBase && !(autoBase && savedBase.eq(autoBase)) ? text("base_gold_rate_usd_per_gm") : "",
    package_gross_wt_kg: text("package_gross_wt_kg"), container_number: text("container_number") || "1",
    freight_usd: text("freight_usd") || "0", insurance_usd: text("insurance_usd") || "0",
    discount_usd: text("discount_usd") || "0", commission_usd: text("commission_usd") || "0",
    lots,
  };

  const addon = new Decimal(ctx.settings.mfg_fixed_addon_usd);
  const pieces = saved.pieces.map((p): Piece => {
    let ar = p.base_gold_lock_usd ?? null;
    if (ar && baseRate) {
      const { touch } = touchFor(p.kt, ctx.settings.kt_touch);
      const derived = baseGoldLockUsd({ net_wt_raw: p.net_wt_raw, computed_net_wt: netWtGm(p), touch, base_rate_usd_per_gm: baseRate }).value;
      if (same(ar, q2(derived)) || same(ar, derived, 1e-6)) ar = null;
    }
    const settingsLabour = laborRateFor(p.kt, ctx.laborRates);
    return {
      ...p,
      base_gold_lock_usd: ar,
      fixed_addon_usd: p.fixed_addon_usd && p.fixed_addon_usd.eq(addon) ? null : p.fixed_addon_usd ?? null,
      labour_rate_inr_per_gm: p.labour_rate_inr_per_gm && settingsLabour && p.labour_rate_inr_per_gm.eq(settingsLabour) ? null : p.labour_rate_inr_per_gm ?? null,
    };
  });
  return { form, pieces, status: text("status") };
}
