/** CSV for the Invoices list export. Pure; the download itself is in Dashboard.tsx. */

type Cell = string | number | null | undefined;

/** One CSV value: quoted when it holds a comma, quote or line break. A value
 *  that Excel would run as a formula (=, +, -, @ at the start) gets a leading
 *  apostrophe, so a buyer name can never become a formula. Numbers stay numbers. */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows → CSV text (CRLF line ends, as Excel writes them). */
export function toCsv(rows: Cell[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export interface InvoiceCsvRow {
  exp_number: string;
  invoice_date: string;
  status: string;
  totals_usd: number | null;
  totals_inr: number | null;
  buyer: { name: string; country: string; city?: string } | null;
}

export const INVOICE_CSV_HEADINGS = ["Invoice no.", "Date", "Buyer", "City", "Country", "Status", "C&F USD", "INR"];

/** The Invoices list as Excel opens it: one row per invoice, amounts as numbers.
 *  Starts with a byte-order mark so Excel reads ₹-free UTF-8 names correctly. */
export function invoicesCsv(rows: InvoiceCsvRow[]): string {
  const num = (v: number | null) => (v === null || v === undefined ? null : Number(Number(v).toFixed(2)));
  return "﻿" + toCsv([
    INVOICE_CSV_HEADINGS,
    ...rows.map((r) => [
      r.exp_number, String(r.invoice_date ?? "").slice(0, 10), r.buyer?.name ?? "", r.buyer?.city ?? "", r.buyer?.country ?? "",
      r.status, num(r.totals_usd), num(r.totals_inr),
    ]),
  ]);
}
