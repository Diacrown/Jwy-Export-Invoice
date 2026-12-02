/** Reads the stone memos exported from the diamond stock system, in either of
 *  its two layouts. Columns are found by their header text.
 *
 *  - The memo register ("MEMO.xlsx": Txn#, Item#, Desc, StnType, Shp, Col, Cla,
 *    Units, Ret, Bal, QPrice, Ref#, Lab, Cert#, Units2…) — every memo to Swan,
 *    one row per memo line. The preferred input: shape, grade and certificate
 *    are columns, and lines not booked back yet are there too.
 *  - A memo-return report ("AR180110.xlsx": Memo #, Item #, Desc, Ret Units,
 *    Price, Ref No, Memo Units2…) — the lines of one return. The total row at
 *    the bottom and lines marked "Unchecked" are skipped.
 *
 *  Either way each line becomes a StoneMemoLine keyed by job no. (Ref No /
 *  Ref# = the packing list's Cust PO). */
import * as XLSX from "xlsx";
import Decimal from "decimal.js";
import type { StoneMemoLine } from "../types";

const h = (s: unknown) => String(s ?? "").replace(/^﻿/, "").toLowerCase().replace(/\s+/g, " ").replace(/[.:]+$/, "").trim();

const RETURN_HEADINGS = {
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

const REGISTER_HEADINGS = {
  memo: ["txn#", "txn #"],
  pos: ["pos"],
  date: ["date"],
  kind: ["it"],
  item: ["item#", "item #"],
  desc: ["desc"],
  stoneType: ["stntype"],
  shape: ["shp"],
  colour: ["col"],
  clarity: ["cla"],
  units: ["units"],
  ret: ["ret"],
  price: ["qprice"],
  priceCcy: ["qfxc"],
  priceUsd: ["nup (usd)"],
  job: ["ref#", "ref #"],
  remarks: ["remarks"],
  lab: ["lab"],
  cert: ["cert#", "cert #"],
  spc: ["spc"],
  units2: ["units2"],
  kindOfStone: ["href#"],
};

type ReturnCol = keyof typeof RETURN_HEADINGS;
type RegisterCol = keyof typeof REGISTER_HEADINGS;
export type MemoHeader =
  | { layout: "return"; row: number; col: Record<ReturnCol, number> }
  | { layout: "register"; row: number; col: Record<RegisterCol, number> };

function columns<K extends string>(cells: string[], headings: Record<K, string[]>): Record<K, number> {
  const at = (names: string[]) => { for (const n of names) { const i = cells.indexOf(n); if (i >= 0) return i; } return -1; };
  return Object.fromEntries(Object.entries<string[]>(headings).map(([k, names]) => [k, at(names)])) as Record<K, number>;
}

/** The heading row, its layout and columns, or null when this isn't a stone memo. */
export function findMemoHeader(grid: unknown[][]): MemoHeader | null {
  for (let r = 0; r < Math.min(grid.length, 10); r++) {
    const cells = (grid[r] ?? []).map(h);
    const reg = columns(cells, REGISTER_HEADINGS);
    if (reg.memo >= 0 && reg.desc >= 0 && reg.price >= 0 && reg.units >= 0 && reg.ret >= 0) return { layout: "register", row: r, col: reg };
    const ret = columns(cells, RETURN_HEADINGS);
    if (ret.memo >= 0 && ret.desc >= 0 && ret.job >= 0 && ret.price >= 0 && (ret.retUnits >= 0 || ret.memoUnits >= 0)) return { layout: "return", row: r, col: ret };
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

/** Pieces for `cts` carats of a memo line issued as `memoPcs` pcs / `memoCts` ct:
 *  all of them when the whole line came back, else pro rata (estimated). */
function piecesFor(cts: number, memoCts: number | null, memoPcs: number | null): { pcs: number | null; estimated: boolean } {
  if (memoPcs === null || memoPcs <= 0 || !Number.isInteger(memoPcs)) return { pcs: null, estimated: false };
  if (memoCts === null || Math.abs(memoCts - cts) < 0.005) return { pcs: memoPcs, estimated: false };
  if (memoCts > 0) return { pcs: Math.max(1, Math.round((memoPcs * cts) / memoCts)), estimated: true };
  return { pcs: null, estimated: false };
}

/** Older register lines have no Ref#: the job no. sits at the start of Remarks
 *  ("1607-02", "1924-02 (1.80MM)") or in brackets in the description ("(1480)"). */
const JOB_IN_REMARKS = /^(\d{4}(?:-\d{2})?)\b(?![.\d])/;
const JOB_IN_DESC = /\((\d{4}(?:-\d{2})?)\)/;

/** Memo lines from a sheet read with `header: 1, raw: true` (numbers stay
 *  numbers); `shown` is the same sheet as displayed, for text such as dates. */
export function memoLinesFromGrid(grid: unknown[][], file: string, shown: unknown[][] = grid): StoneMemoLine[] {
  const head = findMemoHeader(grid);
  if (!head) return [];
  const out: StoneMemoLine[] = [];
  for (let r = head.row + 1; r < grid.length; r++) {
    const c = grid[r] ?? [];
    const t = shown[r] ?? c;
    const text = (i: number) => (i >= 0 ? String(t[i] ?? "").trim() : "");
    const value = (i: number) => (i >= 0 ? num(c[i]) : null);

    if (head.layout === "register") {
      const col = head.col;
      const memo = text(col.memo);
      const desc = text(col.desc);
      if (!memo && !desc) continue;
      const units = value(col.units);
      const ret = value(col.ret) ?? 0;
      // Ret = carats booked back (in the finished pieces). A line with nothing
      // booked back yet is still out with Swan — its stones may be in this
      // shipment, so it counts with the carats issued.
      const open = !(ret > 0);
      const cts = open ? units : ret;
      const ccy = text(col.priceCcy).toUpperCase();
      const rate = !ccy || ccy === "USD" ? value(col.price) : value(col.priceUsd);
      if (cts === null || cts <= 0 || rate === null) continue;
      const units2 = value(col.units2);
      const spc = num(/^(\d+)/.exec(text(col.spc))?.[1]);
      const { pcs, estimated } = piecesFor(cts, units, units2 && units2 > 0 ? units2 : spc);
      const job = text(col.job) || (JOB_IN_REMARKS.exec(text(col.remarks))?.[1] ?? JOB_IN_DESC.exec(desc)?.[1] ?? "");
      const lab = text(col.lab);
      const cert = text(col.cert);
      out.push({
        file, memo, pos: text(col.pos), date: text(col.date), kind: text(col.kind).toUpperCase(), item: text(col.item), desc,
        job, cts: dec(cts), pcs, pcs_estimated: estimated, rate: dec(rate), amount: dec(cts).times(dec(rate)).toDecimalPlaces(2),
        stone_type: text(col.stoneType).toUpperCase() || undefined,
        shape_code: text(col.shape).toUpperCase() || undefined,
        colour: text(col.colour).toUpperCase() || undefined,
        clarity: text(col.clarity).toUpperCase() || undefined,
        certificate: cert ? `${lab} ${cert}`.trim() : undefined,
        open,
      });
      continue;
    }

    const col = head.col;
    const memo = text(col.memo);
    const desc = text(col.desc);
    if (!memo && !desc) continue;                         // the total row
    if (/^unchecked$/i.test(text(col.check))) continue;   // not part of this return
    const cts = value(col.retUnits) ?? value(col.memoUnits);
    const rate = value(col.price);
    if (cts === null || cts <= 0 || rate === null) continue;
    // "Ret Units2" / "Bal. Units2" are not piece counts in this export, so the
    // pieces come from the memo line.
    const { pcs, estimated } = piecesFor(cts, value(col.memoUnits), value(col.memoUnits2));
    const amount = value(col.amount);
    out.push({
      file, memo, pos: text(col.pos), date: text(col.date), kind: text(col.kind).toUpperCase(), item: text(col.item), desc,
      job: text(col.job), cts: dec(cts), pcs, pcs_estimated: estimated, rate: dec(rate),
      amount: amount !== null ? dec(amount) : dec(cts).times(dec(rate)).toDecimalPlaces(2),
    });
  }
  return out;
}

/** True when the workbook is a stone memo (so a file dropped in the
 *  packing-list box can be routed to the Stone memo box). */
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
  throw new Error(`${name} isn't a stone memo — expected the memo register (Txn#, Desc, Units, Ret, QPrice, Ref#) `
    + "or a memo return (Memo #, Desc, Ref No, Price) exported from the stock system.");
}
