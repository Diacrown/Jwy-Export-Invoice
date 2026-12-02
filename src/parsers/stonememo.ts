/** Reads a stone memo-return report ("AR180110.xlsx") exported from the diamond
 *  stock system: one row per memo line of stones issued to Swan, with the job
 *  no. in "Ref No". Columns are found by their header text; the total row at the
 *  bottom and any line marked "Unchecked" are skipped. */
import * as XLSX from "xlsx";
import Decimal from "decimal.js";
import type { StoneMemoLine } from "../types";

const h = (s: unknown) => String(s ?? "").replace(/^﻿/, "").toLowerCase().replace(/\s+/g, " ").replace(/[.:]+$/, "").trim();

const HEADINGS = {
  check: ["√", "✓", "check"],
  memo: ["memo #", "memo no", "memo"],
  pos: ["pos"],
  date: ["date"],
  kind: ["it"],
  item: ["item #", "item no"],
  desc: ["desc", "description"],
  retUnits: ["ret units"],
  price: ["price", "unit price"],
  amount: ["amount"],
  job: ["ref no", "ref"],
  memoUnits: ["memo units"],
  memoUnits2: ["memo units2"],
};
type Col = keyof typeof HEADINGS;

/** The heading row and its columns, or null when this isn't a memo report. */
export function findMemoHeader(grid: unknown[][]): { row: number; col: Record<Col, number> } | null {
  for (let r = 0; r < Math.min(grid.length, 10); r++) {
    const cells = (grid[r] ?? []).map(h);
    const at = (names: string[]) => { for (const n of names) { const i = cells.indexOf(n); if (i >= 0) return i; } return -1; };
    const col = Object.fromEntries(Object.entries(HEADINGS).map(([k, names]) => [k, at(names)])) as Record<Col, number>;
    if (col.memo >= 0 && col.desc >= 0 && col.job >= 0 && col.price >= 0 && (col.retUnits >= 0 || col.memoUnits >= 0)) return { row: r, col };
  }
  return null;
}

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").replace(/,/g, "").trim();
  if (!s || !/^-?\d*\.?\d+$/.test(s)) return null;
  return Number(s);
}
const dec = (n: number) => new Decimal(String(n));

/** Memo lines from a sheet read with `header: 1, raw: true` (numbers stay
 *  numbers); `shown` is the same sheet as displayed, for text such as dates. */
export function memoLinesFromGrid(grid: unknown[][], file: string, shown: unknown[][] = grid): StoneMemoLine[] {
  const head = findMemoHeader(grid);
  if (!head) return [];
  const { row: hr, col } = head;
  const out: StoneMemoLine[] = [];
  for (let r = hr + 1; r < grid.length; r++) {
    const c = grid[r] ?? [];
    const t = shown[r] ?? c;
    const text = (k: Col) => (col[k] >= 0 ? String(t[col[k]] ?? "").trim() : "");
    const value = (k: Col) => (col[k] >= 0 ? num(c[col[k]]) : null);
    const memo = text("memo");
    const desc = text("desc");
    if (!memo && !desc) continue;                         // the total row
    if (/^unchecked$/i.test(text("check"))) continue;     // not part of this return
    const cts = value("retUnits") ?? value("memoUnits");
    const rate = value("price");
    if (cts === null || cts <= 0 || rate === null) continue;
    const memoCts = value("memoUnits");
    const memoPcs = value("memoUnits2");
    // "Ret Units2" / "Bal. Units2" are not piece counts in these exports, so the
    // pieces come from the memo line: all of them when it all came back, else pro rata.
    let pcs: number | null = null;
    let estimated = false;
    if (memoPcs !== null && memoPcs > 0 && Number.isInteger(memoPcs)) {
      if (memoCts === null || Math.abs(memoCts - cts) < 0.005) pcs = memoPcs;
      else if (memoCts > 0) { pcs = Math.max(1, Math.round((memoPcs * cts) / memoCts)); estimated = true; }
    }
    const amount = value("amount");
    out.push({
      file, memo, pos: text("pos"), date: text("date"), kind: text("kind").toUpperCase(), item: text("item"), desc,
      job: text("job"), cts: dec(cts), pcs, pcs_estimated: estimated, rate: dec(rate),
      amount: amount !== null ? dec(amount) : dec(cts).times(dec(rate)).toDecimalPlaces(2),
    });
  }
  return out;
}

/** True when the workbook's first sheet is a memo report (so a file dropped in
 *  the packing-list box can be routed here). */
export async function isStoneMemo(file: Blob): Promise<boolean> {
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", sheetRows: 12 });
    return wb.SheetNames.some((n) => findMemoHeader(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: "" })) !== null);
  } catch {
    return false;
  }
}

export async function parseStoneMemo(file: Blob, name = (file as File).name ?? "stone memo"): Promise<StoneMemoLine[]> {
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  for (const sheet of wb.SheetNames) {
    const ws = wb.Sheets[sheet];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "", blankrows: true });
    if (!findMemoHeader(grid)) continue;
    const shown = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "", blankrows: true });
    return memoLinesFromGrid(grid, name, shown);
  }
  throw new Error(`${name} isn't a stone memo report — expected Memo #, Desc, Ref No and Price columns (the AR… export from the stock system).`);
}
