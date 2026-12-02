/** Reads the Main File — either the "Invoice Feed" tab built by
 *  apps-script/InvoiceFeed.gs (one shipment, already cleaned) or the raw
 *  "Main WS" tab. Downloaded from Google Sheets as CSV (File → Download →
 *  Comma-separated values saves just the open tab) or the whole Main File as
 *  .xlsx. Columns are found by their header text. */
import * as XLSX from "xlsx";
import type { MainWsRow } from "../types";

export const MAIN_WS_SHEET = "Main WS";
export const FEED_SHEET = "Invoice Feed";

const h = (s: unknown) => String(s ?? "").replace(/^﻿/, "").toLowerCase().replace(/\s+/g, " ").replace(/[.:]+$/, "").trim();

function findHeader(grid: string[][]): { row: number; feed: boolean } | null {
  for (let r = 0; r < Math.min(grid.length, 15); r++) {
    const cells = grid[r].map(h);
    if (cells.includes("job no") && cells.includes("style no") && cells.includes("main ws row")) return { row: r, feed: true };
    if (cells.includes("jobno") && cells.includes("itemno")) return { row: r, feed: false };
  }
  return null;
}

/** Invoice Feed rows (FEED_HEADERS in the script). The clerk may have edited
 *  the tab before downloading — a Centre Cert they kept wins over All Certs. */
function feedRowsFromGrid(grid: string[][], hr: number): MainWsRow[] {
  const head = grid[hr].map(h);
  const at = (name: string) => head.indexOf(name);
  const col = {
    job: at("job no"), style: at("style no"), customer: at("customer"), ship_to: at("ship to"), region: at("region"),
    item: at("item"), size: at("size"), qty: at("qty"), kt: at("kt"), colour: at("colour"), stone_type: at("stone type"),
    centre: at("centre stones"), centre_shape: at("centre shape"), centre_grade: at("centre grade"), centre_cert: at("centre cert"),
    side: at("side stones"), all_certs: at("all certs"), gross: at("gross wt"), net: at("net wt"),
    stone_details: at("stone details"), stone_source: at("stone source"), status: at("status"), vendor: at("vendor"),
    qc: at("qc pass date"), ship: at("ship date"), remarks: at("remarks"), main_row: at("main ws row"),
  };
  const out: MainWsRow[] = [];
  for (let r = hr + 1; r < grid.length; r++) {
    const c = grid[r];
    if (!c) continue;
    const get = (i: number) => (i >= 0 ? String(c[i] ?? "").trim() : "");
    const job = get(col.job);
    const style = get(col.style);
    if (!job && !style) continue;
    const centreCert = get(col.centre_cert);
    const remarks = get(col.remarks);
    out.push({
      row: Number.parseInt(get(col.main_row), 10) || r + 1,
      customer: get(col.customer), loc: get(col.region), ship_to: get(col.ship_to),
      job_no: job, item_no: style, style_code: "",
      status: get(col.status), vendor: get(col.vendor), ship_date: get(col.ship),
      centre: get(col.centre), side: get(col.side), mined_or_lab: get(col.stone_type),
      shape_grade: [get(col.centre_shape), get(col.centre_grade)].filter(Boolean).join(" "),
      cert_cells: centreCert ? [centreCert] : [get(col.all_certs)].filter(Boolean),
      remark_cells: centreCert ? [] : [remarks].filter(Boolean),
      feed: {
        item: get(col.item), size: get(col.size), qty: get(col.qty), kt: get(col.kt), colour: get(col.colour),
        centre_shape: get(col.centre_shape), side: get(col.side), gross_wt: get(col.gross), net_wt: get(col.net),
        stone_details: get(col.stone_details), stone_source: get(col.stone_source), qc_date: get(col.qc), remarks,
      },
    });
  }
  return out;
}

function rowsFromGrid(grid: string[][]): MainWsRow[] | null {
  const found = findHeader(grid);
  if (!found) return null;
  if (found.feed) return feedRowsFromGrid(grid, found.row);
  const hr = found.row;
  const head = grid[hr].map(h);
  const first = (...names: string[]) => {
    for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; }
    return -1;
  };
  const all = (name: string) => head.flatMap((x, i) => (x === name ? [i] : []));
  const col = {
    customer: first("customer", "customer name"),
    loc: first("loc", "location"),
    ship_to: first("shipto", "ship to"),
    job_no: first("jobno", "job no"),
    item_no: first("itemno", "item no"),
    style_code: first("style code"),
    status: first("status"),
    vendor: first("vendor"),
    ship_date: first("ship date"),
    centre: first("center diam details", "centre diam details", "center dia details"),
    side: first("side diam details", "side dia details"),
    mined_or_lab: first("mined or lab"),
    shape_grade: first("shape col/clarity", "shape col / clarity"),
    shape: first("shape"),
    grade: first("col/clarity", "col / clarity"),
  };
  const certs = all("cert no");
  const remarks = all("remarks");
  const get = (cells: string[], i: number) => (i >= 0 ? String(cells[i] ?? "").trim() : "");

  const out: MainWsRow[] = [];
  for (let r = hr + 1; r < grid.length; r++) {
    const c = grid[r];
    if (!c) continue;
    const job = get(c, col.job_no);
    const item = get(c, col.item_no);
    if (!job && !item) continue;
    const shapeGrade = col.shape_grade >= 0 ? get(c, col.shape_grade) : [get(c, col.shape), get(c, col.grade)].filter(Boolean).join(" ");
    out.push({
      row: r + 1,
      customer: get(c, col.customer), loc: get(c, col.loc), ship_to: get(c, col.ship_to),
      job_no: job, item_no: item, style_code: get(c, col.style_code),
      status: get(c, col.status), vendor: get(c, col.vendor), ship_date: get(c, col.ship_date),
      centre: get(c, col.centre), side: get(c, col.side), mined_or_lab: get(c, col.mined_or_lab),
      shape_grade: shapeGrade,
      cert_cells: certs.map((i) => get(c, i)).filter(Boolean),
      remark_cells: remarks.map((i) => get(c, i)).filter(Boolean),
    });
  }
  return out;
}

const toGrid = (ws: XLSX.WorkSheet) =>
  XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "", blankrows: true });

/** Parse a Main WS export. Throws a plain-language error for the wrong file. */
export async function parseMainWs(file: Blob, fileName = (file as File).name ?? "main file"): Promise<MainWsRow[]> {
  let grids: string[][][];
  if (/\.(csv|tsv|txt)$/i.test(fileName)) {
    // raw: keep "7763-04", "1/2.50" and "D/VS1" as typed — never as dates or numbers.
    const wb = XLSX.read(await file.text(), { type: "string", raw: true });
    grids = wb.SheetNames.map((n) => toGrid(wb.Sheets[n]));
  } else {
    const buf = await file.arrayBuffer();
    const names = XLSX.read(buf, { type: "array", bookSheets: true }).SheetNames;
    // The whole Main File is large; parse only the Invoice Feed (preferred) or Main WS.
    const pick = (name: string) => names.filter((n) => n.trim().toLowerCase() === name.toLowerCase());
    const wanted = pick(FEED_SHEET).length ? pick(FEED_SHEET) : pick(MAIN_WS_SHEET);
    const wb = XLSX.read(buf, { type: "array", ...(wanted.length ? { sheets: wanted } : {}) });
    grids = (wanted.length ? wanted : wb.SheetNames).map((n) => toGrid(wb.Sheets[n]));
  }
  for (const g of grids) {
    const rows = rowsFromGrid(g);
    if (rows) {
      if (!rows.length) throw new Error(`${fileName} has the ${findHeader(g)?.feed ? FEED_SHEET : "Main WS"} headings but no rows.`);
      return rows;
    }
  }
  throw new Error(
    `${fileName} doesn't look like the Invoice Feed or the Main WS tab — expecting Job No / JobNo and ItemNo columns. ` +
    "In the Main File use Invoice Feed → Open sidebar, then download the Invoice Feed tab (File → Download → Comma-separated values).",
  );
}
