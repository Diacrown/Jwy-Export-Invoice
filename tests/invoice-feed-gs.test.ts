/** apps-script/InvoiceFeed.gs — the Main File script that builds the Invoice
 *  Feed tab. Its pure half runs here in a sandbox, on made-up Main WS rows. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { extractCertificates, parseShapeGrade } from "../src/lib/mainws";
import { grid, loadFeedScript } from "./helpers/feed";

const gs = loadFeedScript();
const H: string[] = gs.FEED_HEADERS;
/** Feed row as { heading: value }. */
const obj = (row: string[]) => Object.fromEntries(H.map((h, i) => [h, row[i]]));
/** A column of the result, as a plain array (the script's arrays come from another realm). */
const col = (res: { rows: string[][] }, h: string) => Array.from(res.rows, (r) => obj(r)[h]);

const SAMPLE = grid([
  { job: "9101", item: "R9101-0200-18YGLG", centre: "1/2.03", side: "16/0.22", shapeGrade: "Oval D/VS1",
    remarks: "R9101-0200-18YGLG Ring M(UK) 18KTYG LGD IGI 111222333", qc: "27-10-26", ship: "29-10-26", loc: "B" },
  { job: "9102", item: "B09102", metal: "18KT", alloy: "Palladium", colour: "WG", centre: "1/1.02", shapeGrade: "Round G/SI2",
    stoneType: "Mined", mol: "Mined", certs: ["GIA 2141438171"], ship: "5-5-26 7-5-26 29-10-2026", shipTo: "WS-SYD", loc: "S" },
  { job: "9103-04", item: "S09103", status: "Shipped", centre: "1/2.03 1/2.06", side: "16/0.06 16/0.06", shapeGrade: "Oval D/VS1",
    certs: ["", "LG444555666 SWAN"], remarks: "S09103 Ring 18KTYW LGD LG444555666 SWAN IGI 777888999", colour: "", ktCol: "18KTYW" },
  { job: "9104", item: "M09104", itemType: "Earrings", metal: "09KT", colour: "RY", stoneType: "Mount", mol: "Mount", vendor: "Elegant", shipTo: "WS-MEL" },
  { job: "9105", item: "B09105", metal: "Alloy", colour: "YA", mol: "LGD Semi", centre: "10/1.47", remarks: "IGI 7+94661734" },
]);

describe("InvoiceFeed.gs — picking a shipment", () => {
  it("takes job numbers in the order typed, finds -PD jobs and reports the missing", () => {
    const res = gs.buildFeedRows_(SAMPLE, { mode: "jobs", jobs: "9102-PD\n9101, 9999  9103-04" });
    assert.deepEqual(col(res, "Job No"), ["9102", "9101", "9103-04"]);
    assert.deepEqual([...res.notFound], ["9999"]);
    assert.equal(res.matched, 3);
  });

  it("finds a row by style number too", () => {
    const res = gs.buildFeedRows_(SAMPLE, { mode: "jobs", jobs: "b09102" });
    assert.equal(obj(res.rows[0])["Job No"], "9102");
  });

  it("filters by vendor, status, ship-to and the last ship date in the cell", () => {
    const swanQc = gs.buildFeedRows_(SAMPLE, { mode: "filter", vendor: "Swan", status: "QC Pass" });
    assert.deepEqual(col(swanQc, "Job No"), ["9101", "9102", "9105"]);
    const syd = gs.buildFeedRows_(SAMPLE, { mode: "filter", vendor: "swan", shipTo: "WS-SYD" });
    assert.deepEqual(col(syd, "Job No"), ["9102"]);
    const shipped = gs.buildFeedRows_(SAMPLE, { mode: "filter", shipDate: "2026-10-29" });
    assert.deepEqual(col(shipped, "Job No"), ["9101", "9102"]);
  });

  it("uses selected sheet rows and ignores the heading row", () => {
    const res = gs.buildFeedRows_(SAMPLE, { mode: "selection", rows: [5, 1, 3, 3] });
    assert.deepEqual(col(res, "Main WS Row"), ["3", "5"]);
  });

  it("refuses an unknown mode", () => {
    assert.throws(() => gs.buildFeedRows_(SAMPLE, {}), /job numbers, selected rows or a filter/);
  });
});

describe("InvoiceFeed.gs — cleaning each row", () => {
  const rows = gs.buildFeedRows_(SAMPLE, { mode: "jobs", jobs: "9101 9102 9103-04 9104 9105" }).rows.map(obj);
  const [lgd, mined, twoCerts, mount, alloy] = rows;

  it("prints certificates, grades, KT and colour the way the invoice needs them", () => {
    assert.equal(lgd["Centre Cert"], "IGI-LG111222333");
    assert.equal(lgd["Centre Shape"], "Oval");
    assert.equal(lgd["Centre Grade"], "D-VS1");
    assert.equal(lgd.KT, "18K");
    assert.equal(lgd.Colour, "Y");
    assert.equal(lgd.Item, "RING");
    assert.equal(lgd["Centre Stones"], "1/2.03");
    assert.equal(lgd["Side Stones"], "16/0.22");
    assert.equal(lgd.Region, "B");
    assert.equal(lgd.Check, "");
    assert.equal(mined["Centre Cert"], "GIA-2141438171");
    assert.equal(mined.KT, "18K-PD");
    assert.equal(mined.Colour, "W");
    assert.equal(mount.KT, "9K");
    assert.equal(mount.Colour, "Y-R");
    assert.equal(mount.Item, "EARRING");
    assert.equal(mount["Stone Type"], "Mount");
  });

  it("keeps job numbers as typed and falls back to Metal KT/COL for the colour", () => {
    assert.equal(twoCerts["Job No"], "9103-04");
    assert.equal(twoCerts.Colour, "Y-W");
  });

  it("reads KT and colour from Remarks when the metal columns are empty", () => {
    const g = grid([{ job: "9201", item: "M09201-WG", metal: "", colour: "", itemType: "", remarks: "M09201-WG Ring L(UK) 09KTWG Mined", mol: "Mined" }]);
    const r = obj(gs.buildFeedRows_(g, { mode: "jobs", jobs: "9201" }).rows[0]);
    assert.equal(r.KT, "9K");
    assert.equal(r.Colour, "W");
    assert.equal(r.Item, "RING");
    assert.doesNotMatch(r.Check, /KT|colour/);
  });

  it("flags what the clerk must look at instead of guessing", () => {
    assert.equal(twoCerts["Centre Cert"], "");
    assert.equal(twoCerts["All Certs"], "IGI-LG444555666, IGI-LG777888999");
    assert.match(twoCerts.Check, /2 certificates/);
    assert.match(twoCerts.Check, /Two centre stones/);
    assert.match(alloy.Check, /No gold KT/);
    assert.match(alloy.Check, /certificate number could not be read/);
    assert.equal(alloy["Stone Type"], "LGD Semi");
  });

  it("leaves the weights blank for the clerk (Main WS has none)", () => {
    assert.equal(lgd["Gross Wt"], "");
    assert.equal(lgd["Net Wt"], "");
  });
});

describe("InvoiceFeed.gs — sidebar", () => {
  it("is inside the script (one-file install) and calls only functions the script has", () => {
    const html: string = gs.SIDEBAR_HTML_;
    assert.match(html, /^<!DOCTYPE html>/);
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1];
    assert.doesNotThrow(() => new Function(script), "sidebar script parses");
    const called = [...script.matchAll(/\)\.(\w+)\((?:opts)?\);/g)].map((m) => m[1]).filter((n) => !["withSuccessHandler", "withFailureHandler"].includes(n));
    assert.deepEqual([...new Set(called)].sort(), ["buildFeed", "countSelectedRows", "getFeedCsv", "getFeedOptions"]);
    for (const fn of called) assert.equal(typeof gs[fn], "function", fn);
  });
});

describe("InvoiceFeed.gs — helpers", () => {
  it("writes CSV the app (and Excel) can read back", () => {
    assert.equal(gs.toCsv_([["a", "b,c"], ['say "hi"', "x\ny"]]), 'a,"b,c"\r\n"say ""hi""","x\ny"\r\n');
  });

  it("reads hand-typed dates", () => {
    assert.equal(gs.lastDate_("29-10-26"), "2026-10-29");
    assert.equal(gs.lastDate_("4.6-26"), "2026-06-04");
    assert.equal(gs.lastDate_("5-5-26 7-5-26 8-5-2026"), "2026-05-08");
    assert.equal(gs.lastDate_("DIC office"), "");
  });

  it("normalises certificates and grades exactly like the app", () => {
    const texts = ["R9 Ring 18KTYG LGD IGI 111222333", "IGI111222333 IGI 444555666", "LG777888999 SWAN", "IGI-LG123123123",
      "GIA 2141438171", "IGI 7+94661734", "123456789", "HRD: 2233445566"];
    for (const t of texts) {
      for (const certColumn of [true, false]) {
        for (const labGrown of [true, false]) {
          assert.deepEqual([...gs.extractCertificates_(t, certColumn, labGrown)], extractCertificates(t, { certColumn, labGrown }), `${t} ${certColumn} ${labGrown}`);
        }
      }
    }
    for (const t of ["Oval D/VS1", "Long Radiant D/VS1", "D VS1", "Round G-H/SI2", "Mount", ""]) {
      const a = gs.parseShapeGrade_(t);
      const b = parseShapeGrade(t);
      assert.deepEqual({ shape: a.shape || null, grade: a.grade || null }, b, t);
    }
  });
});
