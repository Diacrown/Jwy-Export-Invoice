/** Invoices → Open: a saved invoice comes back as it was invoiced, with the
 *  figures that were automatic left blank and typed ones kept. Made-up data. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";

import { groupPiecesIntoLots, lotKey } from "../src/lib/grouping";
import { computeLotTotals, grandTotalCf, type CalcParams } from "../src/lib/calculations";
import { lotSettingsFromForm } from "../src/components/steps/form";
import { restoreInvoice } from "../src/components/steps/reopen";
import type { LoadedInvoice } from "../src/storage/invoices";
import type { DiamondDetail, JewelleryType, Lot, Piece } from "../src/types";
import { HSN, LABOUR, SETTINGS } from "./helpers/reference";

const d = (shape: string, pcs: number, cts: string, rate: string): DiamondDetail => ({ shape, pcs, cts: new Decimal(cts), rate_usd_per_ct: new Decimal(rate) });
function piece(stock: string, kt: string, jtype: JewelleryType, gross: string, diamonds: DiamondDetail[] = [], extra: Partial<Piece> = {}): Piece {
  return {
    stock_no: stock, cust_po: stock, cust_style_no: `R${stock}`, kt_raw: kt, color_raw: "Y", qty: 1, gross_wt: new Decimal(gross),
    net_wt_raw: null, item_category_raw: "RING", item: "RING", kt, color: "YELLOW", jewellery_type: jtype, semi_mount: false,
    diamonds, stones: [], ...extra,
  };
}

const GOLD = new Decimal("4208.4878");
const LOCK_RATIO = SETTINGS.base_gold_lock_ratio ?? 0.0321199;
const prm = (base: Decimal): CalcParams => ({
  gold_rate_usd_per_troy_oz: GOLD, gold_purity: new Decimal("0.999"), labour_inr_usd_rate: new Decimal("95.35"),
  base_gold_rate_usd_per_gm: base, kt_touch: SETTINGS.kt_touch, labor_rates: LABOUR, fixed_addon_usd: new Decimal(10), round_base_lock_2dp: true,
});
const price = (lots: Lot[], base: Decimal) => { for (const lot of lots) computeLotTotals({ lot, ...prm(base) }); return grandTotalCf({ lots }); };

/** What saveInvoice stores for these lots: the figures as used. */
function asSaved(lots: Lot[], header: Record<string, unknown>): LoadedInvoice {
  return {
    header,
    lots: lots.map((l) => ({ lot_no: l.lot_no, key: l.key, wastage_pct: l.wastage_pct, made: l.mode })),
    pieces: lots.flatMap((l) => l.pieces.map((p, i) => {
      const c = l.piece_calcs![i];
      return { ...p, labour_rate_inr_per_gm: c.labour_rate_inr, base_gold_lock_usd: c.base_lock, fixed_addon_usd: c.addon, source: "Saved invoice" };
    })),
  };
}

const PIECES = [
  piece("1", "18", "gold_studded_lgd", "4.9", [d("OVAL", 1, "2.03", "118.21")]),
  piece("2", "18-PD", "gold_studded_lgd", "3.2", [d("ROUND", 1, "1.00", "85")], { labour_rate_inr_per_gm: new Decimal(1500) }),
  piece("3", "18", "gold_mounting", "5.76", [], { base_gold_lock_usd: new Decimal("555.55"), fixed_addon_usd: new Decimal(25) }),
];
const HEADER = {
  id: "inv-1", exp_number: "EXP999/2026-27", invoice_date: "2026-12-12", status: "generated", buyer_id: "b3", bank_id: "k1",
  terms_text: "150 DAYS DA", buyer_order_no: "PO-77", buyer_order_date: "2026-12-01",
  gold_rate_usd_per_troy_oz: GOLD.toNumber(), gold_purity: 0.999, gold_purchase_party: "DIAMOND INDIA LIMITED",
  gold_purchase_invoice_no: "TEST1", gold_purchase_date: "2026-12-01", inr_usd_rate: 95.35, labour_inr_usd_rate: 95.35,
  package_gross_wt_kg: 1.2, container_number: 1, freight_usd: 0, insurance_usd: 0, discount_usd: 0, commission_usd: 0,
};
const CTX = { settings: SETTINGS, hsnTable: HSN, laborRates: LABOUR, lockRatio: LOCK_RATIO };

describe("re-opening a saved invoice", () => {
  it("comes back with the same totals, to the cent", () => {
    const base = GOLD.mul(LOCK_RATIO).toDecimalPlaces(3);
    const mech = { [lotKey(PIECES[2])]: { mode: "mechanized" as const } };
    const lots = groupPiecesIntoLots(PIECES, HSN, new Decimal(0.04), null, mech);
    const usd = price(lots, base);
    const { form, pieces } = restoreInvoice(asSaved(lots, { ...HEADER, base_gold_rate_usd_per_gm: base.toNumber() }), CTX);
    const again = groupPiecesIntoLots(pieces, HSN, new Decimal(0.04), null, lotSettingsFromForm(form.lots));
    assert.equal(price(again, base).toFixed(2), usd.toFixed(2));
    assert.deepEqual(again.map((l) => [l.mode, l.wastage_pct.toString()]), lots.map((l) => [l.mode, l.wastage_pct.toString()]));
  });

  it("leaves what was automatic blank and keeps what was typed", () => {
    const base = GOLD.mul(LOCK_RATIO).toDecimalPlaces(3);
    const lots = groupPiecesIntoLots(PIECES, HSN, new Decimal(0.04), null,
      { [lotKey(PIECES[0])]: { wastage_pct: new Decimal("0.035") } });
    price(lots, base);
    const { form, pieces } = restoreInvoice(asSaved(lots, { ...HEADER, base_gold_rate_usd_per_gm: base.toNumber() }), CTX);
    // details
    assert.equal(form.invoice_number, "EXP999/2026-27");
    assert.equal(form.buyer_id, "b3");
    assert.equal(form.buyer_order_no, "PO-77");
    assert.equal(form.base_gold_rate_usd_per_gm, "");          // = gold × ratio, so automatic
    assert.equal(form.labour_inr_usd_rate, "");                // = invoice FX
    // lots: the typed 3.5 % stays, the HSN 2 % comes back blank
    assert.deepEqual(Object.values(form.lots).map((l) => [l.mode, l.wastage]), [["handcrafted", "3.5"], ["handcrafted", ""]]);
    // pieces: derived AR / default add-on / Settings labour blank; sheet labour and typed values kept
    const [p1, p2, p3] = pieces;
    assert.equal(p1.base_gold_lock_usd, null);
    assert.equal(p1.fixed_addon_usd, null);
    assert.equal(p1.labour_rate_inr_per_gm, null);
    assert.equal(p2.labour_rate_inr_per_gm?.toString(), "1500");
    assert.equal(p3.base_gold_lock_usd?.toString(), "555.55");
    assert.equal(p3.fixed_addon_usd?.toString(), "25");
  });

  it("keeps a base rate that was typed instead of worked out from the gold rate", () => {
    const typed = new Decimal("139.395");
    const lots = groupPiecesIntoLots(PIECES, HSN, new Decimal(0.04));
    price(lots, typed);
    const { form, pieces } = restoreInvoice(asSaved(lots, { ...HEADER, base_gold_rate_usd_per_gm: typed.toNumber(), labour_inr_usd_rate: 95.1 }), CTX);
    assert.equal(form.base_gold_rate_usd_per_gm, "139.395");
    assert.equal(form.labour_inr_usd_rate, "95.1");
    assert.equal(pieces[0].base_gold_lock_usd, null);          // derived from the typed rate, still automatic
  });
});
