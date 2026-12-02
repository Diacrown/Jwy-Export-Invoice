/** Stone memo-return report (AR….xlsx from the stock system) → USD/ct rates,
 *  grades, certificates and CVD/HPHT on the studding rows. Values are made up;
 *  the real-file check at the end runs only when the samples are on this PC. */
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";

import { memoLinesFromGrid, parseStoneMemo } from "../src/parsers/stonememo";
import { applyStoneMemo, describeLine, parseStoneDesc, shapeFamily } from "../src/lib/stonememo";
import { parsePackingLists } from "../src/parsers/sj50";
import type { DiamondDetail, JewelleryType, Piece, StoneMemoLine } from "../src/types";
import { findSample } from "./helpers/reference";

/** The report's headings, as the stock system exports them. */
const HEAD = ["√", "Type", "Memo #", "Memo Type", "Date", "Due Date", "Pos", "IT", "Item #", "Desc", "Ret Units", "Ret Units2",
  "Price", "Amount", "Remark", "SBK ", "Dept ", "Ret to Src", "SRC", "SRC Txn #", "Ref No", "Bal. Units", "Bal. Units2",
  "Memo Units", "Memo Units2", "TFXC", "Unit Price", "Partner", "SP1", "SP2"];

interface R { memo?: string; pos?: number; it?: string; item: string; desc: string; cts: number; price: number; job: string; memoCts?: number; memoPcs: number; check?: string }
function memoRow(r: R): unknown[] {
  const c: unknown[] = HEAD.map(() => "");
  const set = (h: string, v: unknown) => { c[HEAD.indexOf(h)] = v; };
  set("√", r.check ?? "Checked"); set("Type", "CUS"); set("Memo #", r.memo ?? "SA900001"); set("Memo Type", "Local");
  set("Date", "11/4/26"); set("Pos", r.pos ?? 1); set("IT", r.it ?? "PP"); set("Item #", r.item); set("Desc", r.desc);
  set("Ret Units", r.cts); set("Ret Units2", 9.99); set("Price", r.price); set("Amount", Math.round(r.cts * r.price * 100) / 100);
  set("Ref No", r.job); set("Memo Units", r.memoCts ?? r.cts); set("Memo Units2", r.memoPcs); set("TFXC", "USD"); set("Unit Price", r.price);
  set("Partner", "Test Partner");
  return c;
}
const memoGrid = (rows: R[]) => [HEAD, ...rows.map(memoRow), Array.from({ length: 30 }, (_, i) => (i === 21 ? 9.99 : ""))];
const lines = (rows: R[]) => memoLinesFromGrid(memoGrid(rows), "AR900001.xlsx");

const d = (shape: string, pcs: number, cts: string, extra: Partial<DiamondDetail> = {}): DiamondDetail => ({ shape, pcs, cts: new Decimal(cts), ...extra });
function piece(po: string | null, jtype: JewelleryType, diamonds: DiamondDetail[], style = `R${po}`): Piece {
  return {
    stock_no: `S-${po}`, cust_po: po, cust_style_no: style, kt_raw: "18", color_raw: "Y", qty: 1, gross_wt: new Decimal(3),
    item_category_raw: "RING", item: "RING", kt: "18", color: "YELLOW", jewellery_type: jtype, semi_mount: false, diamonds, stones: [],
  };
}

const CENTRE = { it: "SS", item: "LGW900001", desc: "Oval Brilliant Cut D VS1 IGI (LG111222333) (LGD001 -CVD)", cts: 2.03, price: 118.21, job: "9101", memoPcs: 1 };

describe("stone memo — reading the report", () => {
  it("reads each line, skips the total row and unticked lines", () => {
    const ls = lines([CENTRE, { item: "W900002", desc: "White Round D/Cut SI2", cts: 0.19, price: 295, job: "9102", memoPcs: 52 },
      { item: "W900003", desc: "White Round D/Cut SI2", cts: 0.05, price: 295, job: "9102", memoPcs: 11, check: "Unchecked" }]);
    assert.equal(ls.length, 2);
    assert.equal(ls[0].memo, "SA900001");
    assert.equal(ls[0].job, "9101");
    assert.equal(ls[0].kind, "SS");
    assert.equal(ls[0].date, "11/4/26");
    assert.equal(ls[0].cts.toString(), "2.03");
    assert.equal(ls[0].rate.toString(), "118.21");
    assert.equal(ls[1].pcs, 52);
    assert.equal(ls[1].pcs_estimated, false);
  });

  it("works the pieces out pro rata when only part of a memo line came back", () => {
    const [l] = lines([{ item: "W900004", desc: "White Taper Cut VS2", cts: 0.37, memoCts: 0.74, memoPcs: 24, price: 586.78, job: "9103" }]);
    assert.equal(l.pcs, 12);
    assert.equal(l.pcs_estimated, true);
  });

  it("is not fooled by another workbook", () => {
    assert.deepEqual(memoLinesFromGrid([["Sr. No.", "Stock No.", "Cust PO"], ["1", "30227", "7933"]], "x.xls"), []);
  });
});

describe("stone memo — the description", () => {
  it("reads shape, grade, certificate and CVD/HPHT the way the invoice prints them", () => {
    assert.deepEqual(parseStoneDesc(CENTRE.desc, CENTRE.item),
      { shape: "OVAL", grade: "D-VS1", certificates: ["IGI-LG111222333"], origin: "LGD001-CVD", labGrown: true });
    const melee = parseStoneDesc("White Round D/Cut SI2", "W900002");
    assert.deepEqual([melee.shape, melee.grade, melee.certificates, melee.origin, melee.labGrown], ["ROUND", "WHITE-SI2", [], null, false]);
    assert.equal(parseStoneDesc("CCRMB Cut E VVS2 IGI (LG444555666) (LGD001 -CVD)").shape, "RADIANT");
    assert.equal(parseStoneDesc("CCRMB Cut E VVS2").grade, "E-VVS2");
    assert.equal(parseStoneDesc("CMB Cut D VS1 IGI (LG777888999)").shape, "CUSHION");
    assert.equal(parseStoneDesc("Long Cushion Cut D VS1").shape, "CUSHION");
    assert.equal(parseStoneDesc("White Taper Baguette Cut VS2").shape, "TAPER");
    assert.equal(parseStoneDesc("White Princess Cut VS2", "LGW900009").labGrown, true);
    assert.equal(parseStoneDesc("Brown Round Cut SI1").grade, "BROWN-SI1");
    assert.equal(parseStoneDesc("Round Brilliant Cut D VS1 HPHT").origin, "HPHT");
  });

  it("puts the packing list's spellings in the same shape family", () => {
    assert.equal(shapeFamily("TAPPER"), "TAPER");
    assert.equal(shapeFamily("TAPER_BAGUETTE"), "TAPER");
    assert.equal(shapeFamily("PRN"), "PRINCESS");
    assert.equal(shapeFamily("EMERALD"), "EMERALD");
    assert.equal(shapeFamily("RADIANT"), "RADIANT");
  });
});

describe("stone memo — pricing the pieces", () => {
  it("fills the rate, grade, certificate and DIA DETAILS of a centre stone", () => {
    const { pieces, summary } = applyStoneMemo([piece("9101", "gold_studded_lgd", [d("OVAL", 1, "2.03")])], lines([CENTRE]));
    const [row] = pieces[0].diamonds;
    assert.equal(row.rate_usd_per_ct?.toString(), "118.21");
    assert.equal(row.color_clarity, "D-VS1");
    assert.equal(row.certificate_no, "IGI-LG111222333");
    assert.equal(row.origin, "LGD001-CVD");
    assert.equal(row.memo_ref, "SA900001 LGW900001");
    assert.equal(pieces[0].memo?.found, true);
    assert.deepEqual(pieces[0].memo?.notes, []);
    assert.deepEqual([summary.matched, summary.rates, summary.certificates, summary.toCheck], [1, 1, 1, 0]);
  });

  it("prices one row from two parcel lines at the same price", () => {
    const { pieces } = applyStoneMemo([piece("9102", "gold_studded_diamond", [d("ROUND", 63, "0.24")])], lines([
      { item: "W900002", desc: "White Round D/Cut SI2", cts: 0.19, price: 295, job: "9102", memoPcs: 52 },
      { item: "W900002", pos: 2, desc: "White Round D/Cut SI2", cts: 0.05, price: 295, job: "9102", memoPcs: 11 },
    ]));
    assert.equal(pieces[0].diamonds.length, 1);
    assert.equal(pieces[0].diamonds[0].rate_usd_per_ct?.toString(), "295");
    assert.equal(pieces[0].diamonds[0].color_clarity, "WHITE-SI2");
    assert.deepEqual(pieces[0].memo?.notes, []);
  });

  it("splits a row priced at several prices, keeping the packing list's totals", () => {
    const { pieces, summary } = applyStoneMemo([piece("9103", "gold_studded_diamond", [d("ROUND", 1, "0.39"), d("TAPPER", 24, "0.72")])], lines([
      { it: "SS", item: "W900010", desc: "Brown Round Cut SI1", cts: 0.39, price: 436.5, job: "9103", memoPcs: 1 },
      { item: "W900011", pos: 2, desc: "White Taper Cut VS2", cts: 0.37, memoCts: 0.74, memoPcs: 24, price: 586.78, job: "9103" },
      { item: "W900012", pos: 3, desc: "White Taper Cut VS2", cts: 0.24, memoCts: 0.48, memoPcs: 12, price: 657.6, job: "9103" },
      { item: "W900013", pos: 4, desc: "White Taper Cut VS2", cts: 0.11, memoCts: 0.21, memoPcs: 12, price: 485.61, job: "9103" },
    ]));
    const rows = pieces[0].diamonds;
    assert.deepEqual(rows.map((r) => [r.shape, r.pcs, r.cts.toFixed(2), r.rate_usd_per_ct?.toFixed(2)]), [
      ["ROUND", 1, "0.39", "436.50"], ["TAPPER", 12, "0.37", "586.78"], ["TAPPER", 6, "0.24", "657.60"], ["TAPPER", 6, "0.11", "485.61"],
    ]);
    const tapers = rows.filter((r) => r.shape === "TAPPER");
    assert.equal(tapers.reduce((a, r) => a + r.pcs, 0), 24);
    assert.equal(tapers.reduce((a, r) => a.plus(r.cts), new Decimal(0)).toFixed(2), "0.72");
    assert.equal(summary.splits, 1);
    assert.match(pieces[0].memo!.notes!.join(" "), /Split TAPPER 24 pcs \/ 0\.72 ct into 3 rows.*check them/);
  });

  it("fills the rate but flags a piece whose stones don't agree with the memo", () => {
    const { pieces, summary } = applyStoneMemo([piece("9104-02", "gold_studded_diamond", [d("ROUND", 19, "0.27")])], lines([
      { item: "W900020", desc: "White Round D/Cut SI2", cts: 0.27, price: 210, job: "9104-02", memoPcs: 19 },
      { memo: "SA900009", item: "W900020", desc: "White Round D/Cut SI2", cts: 0.01, price: 210, job: "9104-02", memoPcs: 1 },
    ]));
    assert.equal(pieces[0].diamonds[0].rate_usd_per_ct?.toString(), "210");
    assert.match(pieces[0].memo!.notes![0], /memo has 20 pcs \/ 0\.28 ct.*packing list 19 pcs \/ 0\.27 ct/);
    assert.equal(summary.toCheck, 1);
  });

  it("does not price a row when the carats disagree and the prices differ", () => {
    const { pieces } = applyStoneMemo([piece("9105", "gold_studded_diamond", [d("TAPPER", 24, "0.80")])], lines([
      { item: "W1", desc: "White Taper Cut VS2", cts: 0.37, price: 586.78, job: "9105", memoPcs: 12 },
      { item: "W2", pos: 2, desc: "White Taper Cut VS2", cts: 0.24, price: 657.6, job: "9105", memoPcs: 12 },
    ]));
    assert.equal(pieces[0].diamonds.length, 1);
    assert.equal(pieces[0].diamonds[0].rate_usd_per_ct ?? null, null);
    assert.match(pieces[0].memo!.notes![0], /price it by hand/);
  });

  it("never overwrites a typed rate or a Main File certificate, and says when they differ", () => {
    const typed = d("OVAL", 1, "2.03", { rate_usd_per_ct: new Decimal(100), certificate_no: "IGI-LG999999999" });
    const { pieces } = applyStoneMemo([piece("9101", "gold_studded_lgd", [typed])], lines([CENTRE]));
    const [row] = pieces[0].diamonds;
    assert.equal(row.rate_usd_per_ct?.toString(), "100");
    assert.equal(row.certificate_no, "IGI-LG999999999");
    assert.equal(row.color_clarity, "D-VS1");
    const notes = pieces[0].memo!.notes!.join(" ");
    assert.match(notes, /certificate IGI-LG999999999 here, the memo .* says IGI-LG111222333/);
    assert.match(notes, /rate 100\.00 was already typed; the memo .* says 118\.21/);
  });

  it("finds -PD jobs, lists pieces it can't price and memo jobs not in this shipment", () => {
    const ps = [
      piece("9101-PD", "gold_studded_lgd", [d("OVAL", 1, "2.03")]),
      piece("9200", "gold_studded_diamond", [d("ROUND", 17, "0.10")]),
      piece("9300", "gold_mounting", []),
    ];
    const { pieces, summary } = applyStoneMemo(ps, lines([CENTRE, { item: "W9", desc: "White Round D/Cut VS2", cts: 0.02, price: 300, job: "5300-CJ0001", memoPcs: 2 }]));
    assert.equal(pieces[0].diamonds[0].rate_usd_per_ct?.toString(), "118.21");
    assert.deepEqual(summary.unmatched, ["R9200 (job 9200)"]);
    assert.match(pieces[1].memo!.notes![0], /No stone-memo line has job 9200/);
    assert.equal(pieces[2].memo, undefined);
    assert.deepEqual(summary.spare, ["5300-CJ0001: 1 line, 0.02 ct (SA900001)"]);
    assert.equal(summary.spare_jobs, 1);
  });

  it("puts a centre stone and its same-shape side stones on the right rows", () => {
    const ps = [piece("9106", "gold_studded_lgd", [d("MARQUISE", 1, "4.56"), d("MARQUISE", 4, "0.47")])];
    const { pieces } = applyStoneMemo(ps, lines([
      { it: "SS", item: "LGW1", desc: "Marquise Brilliant Cut D VS1 IGI (LG123123123) (LGD001 -CVD)", cts: 4.56, price: 190, job: "9106", memoPcs: 1 },
      { item: "LGW2", pos: 2, desc: "White Marquise Cut VS2", cts: 0.47, price: 69.77, job: "9106", memoPcs: 4 },
    ]));
    assert.deepEqual(pieces[0].diamonds.map((r) => [r.pcs, r.rate_usd_per_ct?.toString(), r.certificate_no ?? null]),
      [[1, "190", "IGI-LG123123123"], [4, "69.77", null]]);
  });

  it("notes a memo stone the piece has no row for, and a lab-grown / natural clash", () => {
    const { pieces } = applyStoneMemo([piece("9101", "gold_studded_diamond", [d("ROUND", 1, "1.00")])], lines([CENTRE]));
    const notes = pieces[0].memo!.notes!.join(" ");
    assert.match(notes, /no OVAL row here/);
    assert.match(notes, /lab-grown .* the packing list says natural/);
  });

  it("counts a memo line once when two downloads overlap", () => {
    const l: StoneMemoLine[] = [...lines([CENTRE]), ...lines([CENTRE])];
    const { summary } = applyStoneMemo([piece("9101", "gold_studded_lgd", [d("OVAL", 1, "2.03")])], l);
    assert.equal(summary.lines, 1);
  });
});

// ── the real files, when they are on this PC (never committed) ──────────────

const PL = findSample("SDJ-JB-060");
const AR = ["AR180110", "AR180111"].map(findSample);
const haveReal = !!PL && AR.every(Boolean);

describe("stone memo — SDJ-JB-060 with AR180110 + AR180111", { skip: haveReal ? false : "sample files not found" }, () => {
  it("prices every stone row of every piece whose job is on the memo", async () => {
    const blob = (f: string) => new Blob([fs.readFileSync(f)]);
    const { pieces } = await parsePackingLists([{ file: blob(PL!), name: path.basename(PL!) }]);
    const memo = (await Promise.all(AR.map((f) => parseStoneMemo(blob(f!), path.basename(f!))))).flat();
    const { pieces: out, summary } = applyStoneMemo(pieces, memo);
    assert.equal(pieces.length, 19);
    assert.equal(summary.matched, 15);
    assert.deepEqual(summary.unmatched.map((u) => u.replace(/.*job /, "").replace(")", "")).sort(), ["7829", "8057"]);
    assert.equal(summary.spare.length, 1);
    assert.equal(summary.certificates, 9);
    assert.equal(summary.splits, 1);
    for (const p of out.filter((x) => x.memo?.found)) {
      for (const r of p.diamonds) assert.ok(r.rate_usd_per_ct, `${p.cust_po} ${r.shape} has a rate`);
    }
    // Splitting never changes a piece's stone totals.
    for (const [a, b] of pieces.map((p, i) => [p, out[i]] as const)) {
      const tot = (x: Piece) => [x.diamonds.reduce((s, r) => s + r.pcs, 0), x.diamonds.reduce((s, r) => s.plus(r.cts), new Decimal(0)).toFixed(3)];
      assert.deepEqual(tot(b), tot(a), a.cust_po ?? "");
    }
  });
});

// ── the memo register (MEMO.xlsx): every memo to Swan, stone details in columns ──

/** The register's headings that matter, in its order (it has 83; the rest are ignored). */
const REG_HEAD = ["Com", "Partner", "AcNo", "Type", "Txn#", "Date", "Pos", "IT", "Item#", "Desc", "StnType", "Shp", "SzGrp", "Col", "Cla",
  "Units", "Bill", "Ret", " Bal", "QFXC", "QPrice", "NUP (USD)", "NAMT (USD)", "CP (USD)", "Ref#", "Remarks", "Lab", "Cert#", "SPC", "Units2", "HRef#"];
interface G { memo?: string; pos?: number; it?: string; item: string; desc: string; type: string; shp: string; col?: string; cla?: string;
  units: number; ret?: number; price: number; nup?: number; cp?: number; job?: string; remarks?: string; lab?: string; cert?: string; pcs?: number }
function regRow(g: G): unknown[] {
  const c: unknown[] = REG_HEAD.map(() => "");
  const set = (k: string, v: unknown) => { c[REG_HEAD.indexOf(k)] = v; };
  const ret = g.ret ?? g.units;
  set("Com", "DCR"); set("Partner", "Test Partner"); set("Type", "L"); set("Txn#", g.memo ?? "SA900100"); set("Date", "11/4/26");
  set("Pos", g.pos ?? 1); set("IT", g.it ?? "PP"); set("Item#", g.item); set("Desc", g.desc); set("StnType", g.type); set("Shp", g.shp);
  set("Col", g.col ?? ""); set("Cla", g.cla ?? ""); set("Units", g.units); set("Bill", 0); set("Ret", ret);
  set(" Bal", Math.round((g.units - ret) * 100) / 100); set("QFXC", "USD"); set("QPrice", g.price);
  set("NUP (USD)", g.nup ?? g.price); set("NAMT (USD)", Math.round(g.units * g.price * 100) / 100); set("CP (USD)", g.cp ?? g.price);
  set("Ref#", g.job ?? ""); set("Remarks", g.remarks ?? ""); set("Lab", g.lab ?? ""); set("Cert#", g.cert ?? "");
  set("SPC", g.pcs ? `${g.pcs} Pc(s)` : ""); set("Units2", g.pcs ?? 0); set("HRef#", g.type === "LGD" ? "LABGROWN" : "NATURAL");
  return c;
}
const register = (rows: G[]) => memoLinesFromGrid([REG_HEAD, ...rows.map(regRow)], "MEMO.xlsx");

const REG_CENTRE: G = { it: "SS", item: "LGW900200", desc: "Oval Brilliant Cut D VS1 IGI (LG111222333) (LGD001 -CVD)", type: "LGD", shp: "OVL",
  col: "D", cla: "VS1", units: 2.03, price: 118.21, job: "9401", lab: "IGI", cert: "LG111222333", pcs: 1 };

describe("stone memo — the memo register (MEMO.xlsx)", () => {
  it("reads QPrice (not the rounded NUP or the cost price), Ret carats, Units2 pieces and the stone columns", () => {
    const [l] = register([{ ...REG_CENTRE, nup: 118.2, cp: 150 }]);
    assert.equal(l.memo, "SA900100");
    assert.equal(l.job, "9401");
    assert.equal(l.rate.toString(), "118.21");
    assert.equal(l.cts.toString(), "2.03");
    assert.equal(l.pcs, 1);
    assert.deepEqual([l.stone_type, l.shape_code, l.colour, l.clarity, l.certificate, l.open], ["LGD", "OVL", "D", "VS1", "IGI LG111222333", false]);
  });

  it("counts a line not booked back yet at the carats issued, and a part-return pro rata", () => {
    const [open, part] = register([
      { item: "W900201", desc: "White Round D/Cut SI1", type: "WHD", shp: "RND", col: "TW", cla: "SI1", units: 0.1, ret: 0, price: 270, job: "9402", pcs: 17 },
      { item: "W900202", desc: "White Taper Cut VS2", type: "WHD", shp: "TAP", col: "TW", cla: "VS2", units: 0.74, ret: 0.37, price: 586.78, job: "9403", pcs: 24 },
    ]);
    assert.deepEqual([open.cts.toString(), open.pcs, open.open], ["0.1", 17, true]);
    assert.deepEqual([part.cts.toString(), part.pcs, part.pcs_estimated, part.open], ["0.37", 12, true, false]);
  });

  it("finds the job of older lines in Remarks or the description when Ref# is empty", () => {
    const ls = register([
      { item: "W1", desc: "White Round D/Cut SI2", type: "WHD", shp: "RND", units: 0.45, price: 280, remarks: "1607-02" },
      { item: "W2", desc: "White Round D/Cut VS2", type: "LGD", shp: "RND", units: 0.14, price: 46.06, remarks: "1924-01 (1.80MM)" },
      { item: "W3", desc: "White Round D/Cut SI2 (1480)", type: "WHD", shp: "RND", units: 0.18, price: 320, remarks: "1.20 MM" },
      { item: "W4", desc: "White Round D/Cut SI2", type: "WHD", shp: "RND", units: 0.27, price: 280, remarks: "1.80*2.00 MM" },
    ]);
    assert.deepEqual(ls.map((l) => l.job), ["1607-02", "1924-01", "1480", ""]);
  });

  it("takes shape, grade and certificate from the columns — Cla wins over the description", () => {
    const [centre, melee, brown, gem, gia] = register([
      REG_CENTRE,
      { item: "W900210", desc: "White Round D/Cut SI2", type: "WHD", shp: "RND", col: "TW", cla: "SI3", units: 0.19, price: 295, job: "9404", pcs: 52 },
      { it: "SS", item: "W900211", desc: "Brown Round Cut SI1", type: "WHD", shp: "RND", col: "C6", cla: "SI1", units: 0.39, price: 436.5, job: "9405", pcs: 1 },
      { item: "W900212", desc: "BLUE SAPPHIRE MARQUISE", type: "SAP", shp: "MQS", col: "BLU", units: 0.14, price: 29.51, job: "9406", pcs: 1 },
      { it: "SS", item: "W900213", desc: "Long Cushion Cut E VS2 GIA (1234567890)", type: "WHD", shp: "CUS", col: "E", cla: "VS2", units: 0.54, price: 724.41, job: "9407", lab: "GIA", cert: "1234567890", pcs: 1 },
    ]).map(describeLine);
    assert.deepEqual(centre, { shape: "OVAL", grade: "D-VS1", certificates: ["IGI-LG111222333"], origin: "LGD001-CVD", labGrown: true });
    assert.deepEqual([melee.shape, melee.grade, melee.labGrown], ["ROUND", "WHITE-SI3", false]);
    assert.equal(brown.grade, "BROWN-SI1");
    assert.deepEqual([gem.shape, gem.grade], ["COLOR STONE", null]);
    assert.deepEqual([gia.shape, gia.grade, gia.certificates], ["CUSHION", "E-VS2", ["GIA-1234567890"]]);
  });

  it("prices pieces from it, notes lines not booked back, and only counts the other jobs", () => {
    const others: G[] = Array.from({ length: 7 }, (_, i) => ({ item: `W8${i}`, desc: "White Round D/Cut SI2", type: "WHD", shp: "RND", units: 0.1, price: 280, job: `50${i}0` }));
    const ps = [
      piece("9401", "gold_studded_lgd", [d("OVAL", 1, "2.03")]),
      piece("9402", "gold_studded_diamond", [d("ROUND", 17, "0.10")]),
      piece("9408", "gold_studded_diamond", [d("BAGUETTE", 9, "0.47")]),
    ];
    const { pieces, summary } = applyStoneMemo(ps, register([
      REG_CENTRE,
      { memo: "SA900101", item: "W900201", desc: "White Round D/Cut SI1", type: "WHD", shp: "RND", col: "TW", cla: "SI1", units: 0.1, ret: 0, price: 270, job: "9402", pcs: 17 },
      { item: "W900220", desc: "White Taper Baguette Cut VS2", type: "WHD", shp: "TAP", col: "TW", cla: "VS2", units: 0.47, price: 634.45, job: "9408", pcs: 9 },
      ...others,
    ]));
    assert.deepEqual(pieces.map((p) => p.diamonds[0].rate_usd_per_ct?.toString()), ["118.21", "270", "634.45"]);
    assert.equal(pieces[0].diamonds[0].certificate_no, "IGI-LG111222333");
    assert.match(pieces[1].memo!.notes!.join(" "), /SA900101 isn't booked back yet/);
    assert.deepEqual(pieces[2].memo!.notes, []);   // a taper parcel priced onto the packing list's baguette row
    assert.equal(summary.matched, 3);
    assert.equal(summary.spare_jobs, 7);
    assert.equal(summary.spare.length, 5);
  });
});

const MEMO = findSample("MEMO.xlsx");
describe("stone memo — SDJ-JB-060 with MEMO.xlsx", { skip: PL && MEMO ? false : "sample files not found" }, () => {
  it("prices every stone row of every piece, including the jobs the AR returns missed", async () => {
    const blob = (f: string) => new Blob([fs.readFileSync(f)]);
    const { pieces } = await parsePackingLists([{ file: blob(PL!), name: path.basename(PL!) }]);
    const { pieces: out, summary } = applyStoneMemo(pieces, await parseStoneMemo(blob(MEMO!), "MEMO.xlsx"));
    assert.equal(summary.matched, 17);
    assert.deepEqual(summary.unmatched, []);
    assert.equal(summary.certificates, 9);
    assert.equal(summary.splits, 1);
    for (const p of out) for (const r of p.diamonds) assert.ok(r.rate_usd_per_ct, `${p.cust_po} ${r.shape} has a rate`);
    for (const job of ["8057", "7829"]) assert.match(out.find((p) => p.cust_po === job)!.memo!.notes!.join(" "), /isn't booked back yet/);
  });
});
