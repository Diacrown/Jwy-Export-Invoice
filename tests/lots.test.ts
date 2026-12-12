/** Per-lot settings (handcrafted / mechanized, wastage, labour) and the 7 %
 *  value-addition rule. Made-up pieces; HSN rows as seeded. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";
import * as XLSX from "xlsx";

import { groupPiecesIntoLots, lotKey, maxWastage } from "../src/lib/grouping";
import { addonToReachFloor, computeLotTotals, grandTotalCf, valueAdditionFloor, type CalcParams } from "../src/lib/calculations";
import { runAll } from "../src/lib/validators";
import { buildWorkbook } from "../src/generators/xlsx";
import { lotFormErrors, lotSettingsFromForm } from "../src/components/steps/form";
import type { DiamondDetail, JewelleryType, Lot, PerInvoiceInputs, Piece } from "../src/types";
import { BANKS, BUYERS, HSN, LABOUR, SETTINGS } from "./helpers/reference";

const d = (shape: string, pcs: number, cts: string, rate: string): DiamondDetail => ({ shape, pcs, cts: new Decimal(cts), rate_usd_per_ct: new Decimal(rate) });
function piece(stock: string, kt: string, jtype: JewelleryType, gross: string, diamonds: DiamondDetail[] = [], extra: Partial<Piece> = {}): Piece {
  return {
    stock_no: stock, cust_po: stock, cust_style_no: `R${stock}`, kt_raw: kt, color_raw: "Y", qty: 1, gross_wt: new Decimal(gross),
    item_category_raw: "RING", item: "RING", kt, color: "YELLOW", jewellery_type: jtype, semi_mount: false, diamonds, stones: [], ...extra,
  };
}

const PRM: CalcParams = {
  gold_rate_usd_per_troy_oz: new Decimal("4339.8413"), gold_purity: new Decimal("0.999"),
  labour_inr_usd_rate: new Decimal("95.1"), base_gold_rate_usd_per_gm: new Decimal("139.395"),
  kt_touch: SETTINGS.kt_touch, labor_rates: LABOUR, fixed_addon_usd: new Decimal(10), round_base_lock_2dp: true,
};
const priced = (lots: Lot[]) => { for (const lot of lots) computeLotTotals({ lot, ...PRM }); return lots; };
const INPUTS: PerInvoiceInputs = {
  invoice_number: "EXP999/2026-27", invoice_date: "2026-12-12", buyer_id: "b3", bank_id: "k1",
  gold_rate_usd_per_troy_oz: PRM.gold_rate_usd_per_troy_oz, gold_purity: PRM.gold_purity,
  gold_purchase_party: "DIAMOND INDIA LIMITED", gold_purchase_invoice_no: "TEST1", gold_purchase_date: "2026-12-01",
  inr_usd_rate: new Decimal("95.35"), labour_inr_usd_rate: PRM.labour_inr_usd_rate, base_gold_rate_usd_per_gm: PRM.base_gold_rate_usd_per_gm,
  package_gross_wt_kg: new Decimal(1), container_number: 1,
  discount_usd: new Decimal(0), freight_usd: new Decimal(0), insurance_usd: new Decimal(0), commission_usd: new Decimal(0),
};

const STUDDED = [piece("1", "18", "gold_studded_lgd", "4.9", [d("OVAL", 1, "2.03", "118.21")]), piece("2", "18-PD", "gold_studded_lgd", "3.2", [d("ROUND", 1, "1.00", "85")])];
const MOUNT = [piece("3", "18", "gold_mounting", "5.76")];
const DEFAULT_WASTAGE = new Decimal(SETTINGS.default_wastage_pct);

describe("lots — handcrafted or mechanized", () => {
  it("defaults to handcrafted with the HSN wastage (studded 4 %, mounting 2 %)", () => {
    const lots = groupPiecesIntoLots([...STUDDED, ...MOUNT], HSN, DEFAULT_WASTAGE);
    assert.deepEqual(lots.map((l) => [l.mode, l.wastage_pct.toString()]), [["handcrafted", "0.04"], ["handcrafted", "0.02"]]);
  });

  it("caps a mechanized lot's wastage at the mechanized norm (studded 2.8 %, mounting 0.4 %, plain 0.9 %)", () => {
    const keys = [lotKey(STUDDED[0]), lotKey(MOUNT[0])];
    const lots = groupPiecesIntoLots([...STUDDED, ...MOUNT], HSN, DEFAULT_WASTAGE, null,
      Object.fromEntries(keys.map((k) => [k, { mode: "mechanized" as const }])));
    assert.deepEqual(lots.map((l) => [l.mode, l.wastage_pct.toString()]), [["mechanized", "0.028"], ["mechanized", "0.004"]]);
    assert.equal(maxWastage(HSN.gold_plain, "mechanized").toString(), "0.009");
    assert.equal(maxWastage({ ...HSN.gold_plain, max_wastage_mechanized: 0.01 }, "mechanized").toString(), "0.01");
  });

  it("18K and 18K-PD share a lot, and the lot key stays the same", () => {
    assert.equal(lotKey(STUDDED[0]), lotKey(STUDDED[1]));
    assert.equal(lotKey(STUDDED[0]), "18|gold_studded_lgd|");
  });
});

describe("lots — wastage and labour set per lot", () => {
  it("uses the wastage typed for a lot, and leaves the other lots alone", () => {
    const set = lotSettingsFromForm({ [lotKey(STUDDED[0])]: { mode: "handcrafted", wastage: "3.5", labour: "" } });
    const lots = groupPiecesIntoLots([...STUDDED, ...MOUNT], HSN, DEFAULT_WASTAGE, null, set);
    assert.deepEqual(lots.map((l) => l.wastage_pct.toString()), ["0.035", "0.02"]);
  });

  it("puts a lot's labour rate on every piece of that lot only", () => {
    const set = lotSettingsFromForm({ [lotKey(STUDDED[0])]: { mode: "handcrafted", wastage: "", labour: "1500" } });
    const withSheetRate = [...STUDDED.map((p) => ({ ...p, labour_rate_inr_per_gm: new Decimal(2000) })), ...MOUNT];
    const [studded, mount] = priced(groupPiecesIntoLots(withSheetRate, HSN, DEFAULT_WASTAGE, null, set));
    assert.deepEqual(studded.piece_calcs!.map((c) => c.labour_rate_inr.toString()), ["1500", "1500"]);
    assert.equal(studded.labour_rate_inr_per_gm?.toString(), "1500");
    assert.equal(mount.piece_calcs![0].labour_rate_inr.toString(), "1275");   // Settings rate, untouched
  });

  it("checks what the clerk typed", () => {
    assert.deepEqual(lotFormErrors({ a: { mode: "handcrafted", wastage: "0.04x", labour: "-5" }, b: { mode: "mechanized", wastage: "2.8", labour: "1275" } }),
      { a: { wastage: "A percent, e.g. 4 or 2.8", labour: "₹ per gram, more than 0" } });
  });
});

describe("lots — the 7 % value-addition rule", () => {
  it("is never under 7 %, even where the HSN norm is lower", () => {
    assert.equal(valueAdditionFloor(HSN.gold_mounting).toString(), "0.07");       // norm 2.5 %
    assert.equal(valueAdditionFloor(HSN.gold_plain).toString(), "0.07");          // norm 3.5 %
    assert.equal(valueAdditionFloor({ min_value_addition: 0.1 }).toString(), "0.1");
  });

  it("blocks a lot under 7 % and the add-on fix lifts it with the smallest whole cent", () => {
    // A heavy plain mounting with a low labour rate lands under 7 %.
    const low = [piece("5", "18", "gold_mounting", "12", [], { labour_rate_inr_per_gm: new Decimal(300) }),
      piece("6", "18", "gold_mounting", "9", [], { labour_rate_inr_per_gm: new Decimal(300) })];
    const lots = priced(groupPiecesIntoLots(low, HSN, DEFAULT_WASTAGE));
    const t = lots[0].totals!;
    const floor = valueAdditionFloor(HSN.gold_mounting);
    assert.ok(t.value_addition_ratio.lt(floor), `value addition ${t.value_addition_ratio} should be under 7 %`);
    const v6 = runAll({ pieces: low, lots, inputs: INPUTS, hsnTable: HSN, defaultWastagePct: DEFAULT_WASTAGE, settings: SETTINGS }).findings.find((f) => f.code === "V6")!;
    assert.equal(v6.passed, false);
    assert.match(v6.message, /under 7\.00% on lot 1/);

    const delta = addonToReachFloor(t, low.length, floor);
    assert.equal(delta.decimalPlaces() <= 2, true);
    const raised = (by: Decimal) => priced(groupPiecesIntoLots(low.map((p) => ({ ...p, fixed_addon_usd: new Decimal(10).add(by) })), HSN, DEFAULT_WASTAGE))[0].totals!;
    assert.ok(raised(delta).value_addition_ratio.gte(floor), "the fix reaches 7 %");
    assert.ok(raised(delta.sub("0.01")).value_addition_ratio.lt(floor), "a cent less would not");
    assert.equal(addonToReachFloor(raised(delta), low.length, floor).toString(), "0");
  });

  it("checks wastage against the lot's own ceiling", () => {
    const set = { [lotKey(STUDDED[0])]: { mode: "mechanized" as const, wastage_pct: new Decimal("0.04") } };
    const lots = priced(groupPiecesIntoLots(STUDDED, HSN, DEFAULT_WASTAGE, null, set));
    const v5 = runAll({ pieces: STUDDED, lots, inputs: INPUTS, hsnTable: HSN, defaultWastagePct: DEFAULT_WASTAGE, settings: SETTINGS })
      .findings.find((f) => f.code === "V5")!;
    assert.equal(v5.passed, false);
    assert.match(v5.message, /lot 1 \(4\.00%, mechanized max 2\.80%\)/);
  });
});

describe("lots — the invoice", () => {
  it("prints MECHANIZED on a mechanized lot and the Settings text on the others", async () => {
    const set = { [lotKey(MOUNT[0])]: { mode: "mechanized" as const } };
    const lots = priced(groupPiecesIntoLots([...STUDDED, ...MOUNT], HSN, DEFAULT_WASTAGE, null, set));
    const inputs = INPUTS;
    const usd = grandTotalCf({ lots });
    const wb = buildWorkbook({ settings: SETTINGS, buyer: BUYERS[1], bank: BANKS[0], buyers: BUYERS, banks: BANKS, inputs, lots,
      totals_usd: usd, totals_inr: usd.mul(inputs.inr_usd_rate), drawdowns: [] });
    const inv = XLSX.read(Buffer.from(await wb.xlsx.writeBuffer()), { type: "buffer" }).Sheets.INVOICE;
    const madeCells = Object.entries(inv).filter(([, c]) => typeof c === "object" && c && /^(HANDCRAFTED|MECHANIZED)$/.test(String((c as XLSX.CellObject).v)))
      .map(([, c]) => String((c as XLSX.CellObject).v));
    assert.deepEqual(madeCells, [SETTINGS.handcrafted_text, "MECHANIZED"]);
  });
});
