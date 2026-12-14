/** Invoices list → CSV for Excel. Made-up rows. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { csvCell, invoicesCsv, toCsv } from "../src/lib/csv";

describe("invoices CSV", () => {
  it("quotes what needs quoting and keeps numbers as numbers", () => {
    assert.equal(toCsv([["a", "b,c", 'say "hi"', 12.5, null]]), 'a,"b,c","say ""hi""",12.5,\r\n');
  });

  it("never lets a cell become a spreadsheet formula", () => {
    assert.equal(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvCell("+91 22"), "'+91 22");
    assert.equal(csvCell("-5"), "'-5");
    assert.equal(csvCell(-5), "-5");
  });

  it("writes one row per invoice with a header, ISO dates and 2-dp amounts", () => {
    const csv = invoicesCsv([
      { exp_number: "EXP999/2026-27", invoice_date: "2026-12-12", status: "generated", totals_usd: 11320.784, totals_inr: 1079436.7,
        buyer: { name: "TEST BUYER PTY LTD", city: "BRISBANE", country: "AUSTRALIA" } },
      { exp_number: "EXP998/2026-27", invoice_date: "2026-12-01T00:00:00", status: "void", totals_usd: null, totals_inr: null, buyer: null },
    ]);
    assert.ok(csv.startsWith("﻿"));
    assert.deepEqual(csv.slice(1).trimEnd().split("\r\n"), [
      "Invoice no.,Date,Buyer,City,Country,Status,C&F USD,INR",
      "EXP999/2026-27,2026-12-12,TEST BUYER PTY LTD,BRISBANE,AUSTRALIA,generated,11320.78,1079436.7",
      "EXP998/2026-27,2026-12-01,,,,void,,",
    ]);
  });
});
