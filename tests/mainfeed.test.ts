/** The Invoice Feed end to end: InvoiceFeed.gs builds it from (made-up) Main WS
 *  rows → CSV → the app's parser → pieces, alone or next to a packing list. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";

import { parseMainWs } from "../src/parsers/mainws";
import { applyMainFile, colourCode, isFeed, itemWord, ktCode, shapeFromText } from "../src/lib/mainfeed";
import { runAll } from "../src/lib/validators";
import { missingWeight } from "../src/components/steps/form";
import type { MainWsRow, Piece } from "../src/types";
import { grid, loadFeedScript, type WsRow } from "./helpers/feed";

const gs = loadFeedScript();

const ROWS: WsRow[] = [
  { job: "9101", item: "R9101-0200-18YGLG", centre: "1/2.03", side: "16/0.22", shapeGrade: "Long Radiant D/VS1",
    remarks: "R9101 Ring 18KTYG LGD IGI 111222333", details: "Radiant 1pc D/VS1 Round 1.1mm 16 pcs" },
  { job: "9102", item: "B09102", centre: "10/1.47", side: "10/1.40", mol: "LGD Semi", colour: "WG" },
  { job: "9103", item: "B09103", mol: "Mount", stoneType: "Mount", metal: "14KT", colour: "YW", itemType: "Pendant" },
  { job: "9104", item: "M09104", centre: "1/0.26", side: "1/0.25", mol: "Color Semi", shipTo: "WS-MEL" },
  { job: "9105", item: "S09105", metal: "Silver", colour: "" },
  { job: "9106", item: "S09106", centre: "1/2.03 1/2.06", side: "16/0.06 16/0.06", shapeGrade: "Oval D/VS1",
    certs: ["LG444555666", "IGI 777888999"] },
];

/** What the clerk downloads: the script's feed rows as CSV. */
async function feedRows(jobs: string, edit?: (rows: string[][]) => void): Promise<MainWsRow[]> {
  const built = gs.buildFeedRows_(grid(ROWS), { mode: "jobs", jobs });
  const values: string[][] = [Array.from(gs.FEED_HEADERS as string[]), ...Array.from(built.rows as string[][], (r) => Array.from(r))];
  edit?.(values);
  return parseMainWs(new Blob([gs.toCsv_(values)]), "Invoice Feed 2026-11-25 1030.csv");
}

const by = (ps: Piece[], job: string) => ps.find((p) => p.cust_po === job)!;

describe("Invoice Feed download", () => {
  it("is recognised as a feed and keeps text as typed", async () => {
    const rows = await feedRows("9101 9102");
    assert.ok(isFeed(rows));
    assert.equal(rows[0].job_no, "9101");
    assert.equal(rows[0].row, 2);                        // the Main WS row, not the feed row
    assert.equal(rows[0].centre, "1/2.03");
    assert.equal(rows[0].shape_grade, "Long Radiant D-VS1");
    assert.deepEqual(rows[0].cert_cells, ["IGI-LG111222333"]);
    assert.equal(rows[0].feed?.kt, "18K");
  });

  it("a raw Main WS export is not a feed", async () => {
    const csv = gs.toCsv_(grid(ROWS.slice(0, 1)));
    assert.equal(isFeed(await parseMainWs(new Blob([csv]), "Main WS.csv")), false);
  });
});

describe("pieces from the feed alone", () => {
  it("builds one piece per row with KT, colour, type and stones", async () => {
    const { pieces, offByDefault, summary } = applyMainFile([], await feedRows("9101 9102 9103 9104"));
    assert.equal(pieces.length, 4);
    assert.deepEqual(offByDefault, []);
    assert.deepEqual(summary.feed, { added: 4, skipped: [], withPackingList: false });

    const lgd = by(pieces, "9101");
    assert.equal(lgd.stock_no, "MF-9101");
    assert.equal(lgd.cust_style_no, "R9101-0200-18YGLG");
    assert.equal(lgd.kt, "18");
    assert.equal(lgd.color, "YELLOW");
    assert.equal(lgd.item, "RING");
    assert.equal(lgd.jewellery_type, "gold_studded_lgd");
    assert.equal(lgd.from_main_file, true);
    assert.equal(lgd.diamonds[0].shape, "RADIANT");
    assert.equal(lgd.diamonds[0].certificate_no, "IGI-LG111222333");
    assert.equal(lgd.diamonds[0].color_clarity, "D-VS1");
    assert.deepEqual(lgd.diamonds.map((d) => [d.shape, d.pcs, d.cts.toString()]), [["RADIANT", 1, "2.03"], ["ROUND", 16, "0.22"]]);
    assert.equal(lgd.main_ws?.filled_certificate, true);
    assert.match(lgd.main_ws!.notes!.join(" "), /Side-stone shapes .* ROUND .*Round 1\.1mm 16 pcs/);
    assert.equal(summary.certificates, 1);

    const semi = by(pieces, "9102");
    assert.equal(semi.semi_mount, true);
    assert.equal(semi.color, "WHITE");

    const mount = by(pieces, "9103");
    assert.equal(mount.jewellery_type, "gold_mounting");
    assert.equal(mount.diamonds.length, 0);
    assert.equal(mount.kt, "14");
    assert.equal(mount.color, "YELLOW & WHITE");
    assert.equal(mount.item, "PENDANT");

    const colour = by(pieces, "9104");
    assert.equal(colour.jewellery_type, "gold_studded_colorstone");
    assert.ok(colour.diamonds.every((d) => d.origin === "SEMI-PRECIOUS STONE"));
    assert.equal(colour.main_ws?.ship_to, "WS-MEL");
  });

  it("starts with no weight, so V17 blocks until the gross weight is typed", async () => {
    const { pieces } = applyMainFile([], await feedRows("9101"));
    const p = pieces[0];
    assert.equal(missingWeight(p), true);
    const inputs = { inr_usd_rate: new Decimal(92), labour_inr_usd_rate: new Decimal(92) } as never;
    const v17 = (ps: Piece[]) => runAll({ pieces: ps, lots: [], inputs, hsnTable: {} as never, defaultWastagePct: new Decimal(0.04) })
      .findings.find((f) => f.code === "V17")!;
    assert.equal(v17([p]).passed, false);
    assert.match(v17([p]).message, /R9101-0200-18YGLG/);
    assert.equal(v17([{ ...p, gross_wt: new Decimal("5.81") }]).passed, true);
  });

  it("takes weights typed into the feed tab before download", async () => {
    const rows = await feedRows("9101", (v) => {
      const g = v[0].indexOf("Gross Wt");
      v[1][g] = "5.808 g";
      v[1][g + 1] = "5.31";
    });
    const p = applyMainFile([], rows).pieces[0];
    assert.equal(p.gross_wt.toString(), "5.808");
    assert.equal(p.net_wt_raw?.toString(), "5.31");
    assert.equal(missingWeight(p), false);
  });

  it("skips a row with no gold KT and says why", async () => {
    const { pieces, summary } = applyMainFile([], await feedRows("9101 9105"));
    assert.equal(pieces.length, 1);
    assert.match(summary.feed!.skipped[0], /S09105 — no gold KT/);
  });

  it("uses the last of two centre stones and leaves both certificates to the clerk", async () => {
    const p = applyMainFile([], await feedRows("9106")).pieces[0];
    assert.deepEqual(p.diamonds.map((d) => [d.pcs, d.cts.toString()]), [[1, "2.06"], [16, "0.06"]]);
    assert.equal(p.diamonds[0].certificate_no, undefined);
    assert.match(p.main_ws!.notes!.join(" "), /2 centre stones/);
    assert.match(p.main_ws!.notes!.join(" "), /2 certificates \(IGI-LG444555666, IGI-LG777888999\)/);
  });

  it("a Centre Cert the clerk kept in the feed tab wins", async () => {
    const rows = await feedRows("9106", (v) => { v[1][v[0].indexOf("Centre Cert")] = "IGI-LG777888999"; });
    const p = applyMainFile([], rows).pieces[0];
    assert.equal(p.diamonds[0].certificate_no, "IGI-LG777888999");
  });
});

describe("feed next to Swan's packing list", () => {
  const packed = (): Piece => ({
    stock_no: "B1", cust_po: "9101", cust_style_no: "R9101-0200-18YGLG", kt_raw: "18K", color_raw: "Y", qty: 1,
    gross_wt: new Decimal("5.808"), item_category_raw: "Cust RG", item: "RING", kt: "18", color: "YELLOW",
    jewellery_type: "gold_studded_lgd", semi_mount: false, stones: [],
    diamonds: [{ shape: "RADIANT", pcs: 1, cts: new Decimal("2.03") }, { shape: "ROUND", pcs: 16, cts: new Decimal("0.22") }],
  });

  it("fills the packing-list piece and adds the rest unticked", async () => {
    const { pieces, offByDefault, summary } = applyMainFile([packed()], await feedRows("9101 9102"));
    assert.equal(pieces.length, 2);
    const p = by(pieces, "9101");
    assert.equal(p.stock_no, "B1");
    assert.equal(p.from_main_file, undefined);
    assert.equal(p.diamonds[0].certificate_no, "IGI-LG111222333");
    const extra = by(pieces, "9102");
    assert.equal(extra.from_main_file, true);
    assert.deepEqual(offByDefault, [extra.stock_no]);
    assert.match(extra.main_ws!.notes![0], /not on Swan's packing list/);
    assert.equal(summary.matched, 1);
    assert.deepEqual(summary.feed, { added: 1, skipped: [], withPackingList: true });
  });

  it("applying the feed again keeps typed weights and adds nothing twice", async () => {
    const rows = await feedRows("9101 9102");
    const first = applyMainFile([packed()], rows).pieces;
    const typed = first.map((p) => (p.from_main_file ? { ...p, gross_wt: new Decimal("4.2") } : p));
    const again = applyMainFile(typed, rows);
    assert.equal(again.pieces.length, 2);
    assert.equal(by(again.pieces, "9102").gross_wt.toString(), "4.2");
    assert.deepEqual(again.offByDefault, []);
  });
});

describe("value helpers", () => {
  it("reads KT, colour, item and shape the way the script writes them — or raw", () => {
    assert.equal(ktCode("18K"), "18K");
    assert.equal(ktCode("09KT"), "9K");
    assert.equal(ktCode("18KTYG"), "18K");
    assert.equal(ktCode("18K-PD"), "18K-PD");
    assert.equal(ktCode("Silver"), "");
    assert.equal(colourCode("YG"), "Y");
    assert.equal(colourCode("18KTYW"), "Y-W");
    assert.equal(colourCode("Y-W"), "Y-W");
    assert.equal(colourCode("PG"), "R");
    assert.equal(colourCode("White Gold"), "W");
    assert.equal(itemWord("Earrings"), "EARRING");
    assert.equal(itemWord("Band"), "RING");
    assert.equal(itemWord("Brooch"), "BROOCH");
    assert.equal(shapeFromText("Long Radiant"), "RADIANT");
    assert.equal(shapeFromText("Emerald Cut"), "EMERALD");
    assert.equal(shapeFromText("Oval"), "OVAL");
    assert.equal(shapeFromText("Kite"), "KITE");
    assert.equal(shapeFromText(""), "");
  });
});
