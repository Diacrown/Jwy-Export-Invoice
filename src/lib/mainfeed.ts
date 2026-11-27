/** Pieces from the Main File's "Invoice Feed" tab (apps-script/InvoiceFeed.gs).
 *
 *  The feed is one shipment's rows of Main WS, already cleaned. With Swan's
 *  packing list it only fills certificates / grades / ship-to (lib/mainws.ts);
 *  a feed row with no packing-list piece — or a feed on its own — becomes a
 *  piece here. Main WS has no weights, labour or USD/ct rates, so those pieces
 *  need the gross weight (and rates) typed on the Pieces step.
 */
import Decimal from "decimal.js";
import type { DiamondDetail, MainWsMatch, MainWsRow, Piece } from "../types";
import { SHAPE_CANONICAL, applyMappings } from "./mappings";
import { applyMainWs, isLabGrown, parseShapeGrade, parseStonePairs, rowCertificates, type MainWsSummary } from "./mainws";

export const isFeed = (rows: MainWsRow[]) => rows.length > 0 && rows.every((r) => !!r.feed);

// ── values (same rules as the script, for feeds edited by hand) ─────────────

/** "18K", "18KT", "09KT", "18KTYG" → "18K"; "18K-PD" stays. "" when there is none. */
export function ktCode(raw: string): string {
  const m = /^\s*0?(9|10|14|18|22)\s*K(?:T|ARAT)?/i.exec(raw ?? "");
  if (!m) return "";
  return `${m[1]}K${/-?\bPD\b|PALLAD/i.test(raw) && m[1] === "18" ? "-PD" : ""}`;
}

/** "YG" → "Y", "WG" → "W", "RG"/"PG" → "R", "YW" → "Y-W", "Y-W" stays. */
export function colourCode(raw: string): string {
  const s = (raw ?? "").toUpperCase().replace(/^\s*\d+\s*K(T|ARAT)?/, "")
    .replace(/YELLOW/g, "Y").replace(/WHITE/g, "W").replace(/ROSE|PINK/g, "R").replace(/GOLD/g, "");
  const letters = s.replace(/P/g, "R").replace(/[^YWR]/g, "");
  return ["Y", "W", "R"].filter((c) => letters.includes(c)).join("-");
}

const ITEMS: [RegExp, string][] = [
  [/EAR|STUD|HOOP|HUGGIE|DROP/, "EARRING"], [/PENDANT|PNDT/, "PENDANT"], [/NECKLACE|NECKLET/, "NECKLACE"],
  [/BANGLE/, "BANGLE"], [/BRACELET|BRCLT/, "BRACELET"], [/CHAIN/, "CHAIN"], [/RING|BAND/, "RING"],
];

/** Main WS ItemType → the word the invoice prints ("Earrings" → "EARRING"). */
export function itemWord(raw: string): string {
  const t = (raw ?? "").trim().toUpperCase();
  return ITEMS.find(([re]) => re.test(t))?.[1] ?? t;
}

const SHAPE_WORDS = Object.keys(SHAPE_CANONICAL).sort((a, b) => b.length - a.length);

/** "Long Radiant" → "RADIANT", "Oval" → "OVAL", "" → "". */
export function shapeFromText(text: string): string {
  const t = (text ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return "";
  if (SHAPE_CANONICAL[t]) return SHAPE_CANONICAL[t];
  const word = SHAPE_WORDS.find((w) => new RegExp(`\\b${w}\\b`).test(t));
  return word ? SHAPE_CANONICAL[word] : t.toUpperCase();
}

/** "3.250", "3,25 g" → 3.25; blank / 0 / text → null. */
function weight(raw: string): Decimal | null {
  const t = (raw ?? "").trim().replace(/\s*(g|gm|gms|grams?)$/i, "").replace(",", ".");
  return /^\d*\.?\d+$/.test(t) && Number(t) > 0 ? new Decimal(t) : null;
}

// ── one feed row → one piece ────────────────────────────────────────────────

const NOT_ON_PACKING_LIST =
  "In the Invoice Feed but not on Swan's packing list — tick it to put it on this invoice and type its gross weight.";

/** A piece from one feed row, or why it can't be one. `stock_no` is set by piecesFromFeed. */
export function pieceFromFeed(row: MainWsRow): { piece: Piece } | { error: string } {
  const f = row.feed;
  const label = row.item_no || row.job_no || `row ${row.row}`;
  if (!f) return { error: `${label}: not an Invoice Feed row.` };
  const kt = ktCode(f.kt);
  if (!kt) return { error: `${label} — no gold KT in the Main File${f.kt ? ` ("${f.kt}")` : ""}.` };
  const colour = colourCode(f.colour);
  if (!colour) return { error: `${label} — no metal colour in the Main File.` };

  const notes: string[] = [];
  const centreShape = shapeFromText(f.centre_shape);
  let centre = parseStonePairs(row.centre);
  let side = parseStonePairs(row.side);
  if (centre.length > 1) {
    notes.push(`Main WS lists ${centre.length} centre stones (${row.centre}); the last one is used — check it against the piece.`);
    const same = side.length === centre.length && side.every((s) => s.pcs === side[0].pcs && s.cts === side[0].cts);
    if (same) side = [side[0]];
    centre = [centre[centre.length - 1]];
  }
  const dec = (n: number) => new Decimal(String(n));
  const diamonds: DiamondDetail[] = [
    ...centre.map((p) => ({ shape: centreShape || "ROUND", pcs: p.pcs, cts: dec(p.cts) })),
    ...side.map((p) => ({ shape: "ROUND", pcs: p.pcs, cts: dec(p.cts) })),
  ];
  if (side.length) {
    notes.push(`Side-stone shapes aren't in the Main File, so they're set to ROUND — change them if needed.${f.stone_details ? ` Main WS: "${f.stone_details}".` : ""}`);
  }
  if (centre.length && !centreShape) notes.push("Main WS has no centre-stone shape — set to ROUND.");

  const piece: Piece = {
    stock_no: "",
    cust_po: row.job_no || null,
    cust_style_no: row.item_no || row.job_no,
    kt_raw: kt,
    color_raw: colour,
    size: f.size || null,
    qty: Math.max(1, Number.parseInt(f.qty, 10) || 1),
    gross_wt: weight(f.gross_wt) ?? new Decimal(0),
    net_wt_raw: weight(f.net_wt),
    remarks: f.remarks || null,
    item_category_raw: itemWord(f.item) || "JEWELLERY",
    source: "Main File",
    region: row.loc || null,
    product_category: row.mined_or_lab || null,
    labour_rate_inr_per_gm: null,
    synthetic_stock: true,
    item: "", kt: "", color: "", jewellery_type: "gold_plain", semi_mount: false,
    diamonds, stones: [],
    from_main_file: true,
  };
  applyMappings(piece);

  // The centre stone is row 0 by construction — fill its certificate and grade.
  const certs = rowCertificates(row, isLabGrown(piece, row.mined_or_lab));
  const { shape, grade } = parseShapeGrade(row.shape_grade);
  let filledCert = false;
  let filledGrade = false;
  if (centre.length && piece.diamonds[0]) {
    const d0 = piece.diamonds[0];
    if (certs.length === 1 && d0.pcs === 1) { d0.certificate_no = certs[0]; filledCert = true; }
    if (grade) { d0.color_clarity = grade; filledGrade = true; }
  }
  if (certs.length > 1) notes.push(`Main WS lists ${certs.length} certificates (${certs.join(", ")}) — type the one for this stone.`);

  const match: MainWsMatch = {
    found: true, by: "job", row: row.row,
    customer: row.customer, ship_to: row.ship_to, job_no: row.job_no, item_no: row.item_no, status: row.status,
    mined_or_lab: row.mined_or_lab, centre: row.centre, side: row.side,
    shape, grade, certificates: certs, centre_row: centre.length ? 0 : null,
    filled_certificate: filledCert, filled_grade: filledGrade, notes,
  };
  return { piece: { ...piece, main_ws: match } };
}

/** Pieces for feed rows; stock nos "MF-<job>" kept clear of `taken`. */
export function piecesFromFeed(rows: MainWsRow[], taken: Set<string> = new Set()): { pieces: Piece[]; skipped: string[] } {
  const pieces: Piece[] = [];
  const skipped: string[] = [];
  const used = new Set(taken);
  for (const r of rows) {
    const res = pieceFromFeed(r);
    if ("error" in res) { skipped.push(res.error); continue; }
    const base = `MF-${(r.job_no || res.piece.cust_style_no).replace(/\s+/g, "")}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    pieces.push({ ...res.piece, stock_no: id });
  }
  return { pieces, skipped };
}

export interface MainFileResult {
  pieces: Piece[];
  /** Stock nos to leave unticked: feed pieces that aren't on the packing list. */
  offByDefault: string[];
  summary: MainWsSummary;
}

/**
 * Apply a Main File download to the loaded pieces.
 * - Raw Main WS: fill certificates / grades on the packing-list pieces only.
 * - Invoice Feed, no packing list: every feed row becomes a piece.
 * - Invoice Feed + packing list: fill the packing-list pieces, then add the feed
 *   rows Swan's list doesn't have as unticked pieces.
 * Pieces already built from the feed are kept as they are (typed weights stay).
 */
export function applyMainFile(pieces: Piece[], rows: MainWsRow[]): MainFileResult {
  const fromFeed = pieces.filter((p) => p.from_main_file);
  const pack = pieces.filter((p) => !p.from_main_file);
  if (!isFeed(rows)) {
    const r = applyMainWs(pack, rows);
    return { pieces: [...r.pieces, ...fromFeed], offByDefault: [], summary: r.summary };
  }

  const r = pack.length ? applyMainWs(pack, rows) : null;
  const usedRows = new Set([...(r?.pieces ?? []), ...fromFeed].filter((p) => p.main_ws?.found).map((p) => p.main_ws!.row));
  const leftover = rows.filter((row) => !usedRows.has(row.row));
  const built = piecesFromFeed(leftover, new Set(pieces.map((p) => p.stock_no)));
  const extra = pack.length
    ? built.pieces.map((p) => ({ ...p, main_ws: { ...p.main_ws!, notes: [NOT_ON_PACKING_LIST, ...(p.main_ws?.notes ?? [])] } }))
    : built.pieces;
  const all = [...(r?.pieces ?? []), ...fromFeed, ...extra];

  const base: MainWsSummary = r?.summary ?? {
    rows: rows.length, matched: extra.length, unmatched: [], certificates: 0, grades: 0, toCheck: 0,
  };
  const feedFilled = (k: "filled_certificate" | "filled_grade") => extra.filter((p) => p.main_ws?.[k]).length;
  const summary: MainWsSummary = {
    ...base,
    certificates: base.certificates + feedFilled("filled_certificate"),
    grades: base.grades + feedFilled("filled_grade"),
    toCheck: base.toCheck + extra.filter((p) => (p.main_ws?.notes?.length ?? 0) > 0).length,
    feed: { added: extra.length, skipped: built.skipped, withPackingList: pack.length > 0 },
  };
  return { pieces: all, offByDefault: pack.length ? extra.map((p) => p.stock_no) : [], summary };
}
