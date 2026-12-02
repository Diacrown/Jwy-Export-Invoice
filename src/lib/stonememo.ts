/** Price the studding rows from the stock system's stone memos — the memo
 *  register ("MEMO.xlsx") or a memo-return report ("AR180110.xlsx"). Pure
 *  functions — the sheet reader is parsers/stonememo.ts.
 *
 *  Stones go to Swan on memo and come back set in the finished pieces. Each memo
 *  line carries the job no. (Ref# / Ref No = the packing list's Cust PO), the
 *  stone (Shp / Col / Cla / Cert# columns, or "Oval Brilliant Cut D VS1 IGI
 *  (LG847601174) (LGD001 -CVD)"), the carats and the USD/ct price (QPrice /
 *  Price) — the one figure neither the packing list nor the Main File has, and
 *  the rate the invoice prints. For each piece:
 *  - its job's memo lines are paired with its studding rows by shape;
 *  - only EMPTY rate / colour-clarity / certificate / DIA DETAILS cells are filled;
 *  - a row the memo prices at several prices (taper parcels from three sieves) is
 *    split, one row per price — the manual workbook splits by sieve too (EXP546);
 *  - when the carats don't agree the rate is filled only if every line has the
 *    same price, and the piece gets a note. Nothing is guessed.
 */
import Decimal from "decimal.js";
import type { DiamondDetail, Piece, StoneMemoLine, StoneMemoMatch } from "../types";
import { extractCertificates, parseShapeGrade } from "./mainws";

// ── reading a memo line's description ────────────────────────────────────────

/** Shape words in memo descriptions and packing-list headings → one family, so
 *  "CCRMB Cut" meets RADIANT, "Tapper" meets "Taper Baguette Cut", "Prn" meets
 *  "Princess Cut". The first match wins. */
const SHAPES: [RegExp, string][] = [
  [/\bCCRMB\b|\bRADIANT\b|\bRDNT\b/, "RADIANT"],
  [/\bCMB\b|\bCUSHION\b|\bCU\b/, "CUSHION"],
  [/\bTAPP?ER\b/, "TAPER"],
  [/\bBAGUETTES?\b|\bBUG\b/, "BAGUETTE"],
  [/\bPRINCESS\b|\bPRN\b/, "PRINCESS"],
  [/\bEMERA?LD\b|\bEMERLD\b|\bEM\b/, "EMERALD"],
  [/\bOVAL\b|\bOVL\b|\bOV\b/, "OVAL"],
  [/\bPEARS?\b|\bPE\b/, "PEAR"],
  [/\bMARQUISE\b|\bMQ\b/, "MARQUISE"],
  [/\bHEART\b|\bHRT\b/, "HEART"],
  [/\bTRILLION\b|\bTRL\b/, "TRILLION"],
  [/\bASSCHER\b/, "ASSCHER"],
  [/\bTRAPEZOID\b|\bTRAP\b|\bTRPZ\b/, "TRAPEZOID"],
  [/\bROUND\b|\bRD\b/, "ROUND"],
];

function knownShape(text: string): string | null {
  for (const [re, fam] of SHAPES) if (re.test(text)) return fam;
  return null;
}

/** A packing-list shape ("TAPPER", "TAPER_BAGUETTE", "PRN") as its family. */
export function shapeFamily(text: string | null | undefined): string | null {
  const t = (text ?? "").toUpperCase().replace(/_/g, " ");
  return knownShape(t) ?? (t.trim() || null);
}

const CLARITY = /\b(FL|IF|VVS1|VVS2|VVS|VS1|VS2|VS|SI1|SI2|SI3|SI|I1|I2|I3)\b/;
const COLOUR_WORD = /\b(WHITE|BROWN|YELLOW|PINK|BLUE|BLACK|GREEN|GREY|GRAY|CHAMPAGNE|COGNAC)\b/;
const ORIGIN = /\b(LGD\d{3})?\s*-?\s*\b(CVD|HPHT)\b/;

export interface StoneDesc {
  shape: string | null;
  /** As the manual workbook prints it: "D-VS1" for a graded stone, "WHITE-VS2" for melee. */
  grade: string | null;
  certificates: string[];
  /** DIA DETAILS: "LGD001-CVD". */
  origin: string | null;
  labGrown: boolean;
}

export function parseStoneDesc(desc: string, item = ""): StoneDesc {
  const t = (desc ?? "").toUpperCase();
  const o = ORIGIN.exec(t);
  const origin = o ? (o[1] ? `${o[1]}-${o[2]}` : o[2]) : null;
  const labGrown = /^LG/i.test(item.trim()) || !!origin || /\bLG-?\d{7,12}\b/.test(t) || /\bLGD\b|\bLAB[- ]?GROWN\b/.test(t);
  let grade = parseShapeGrade(desc ?? "").grade;
  if (!grade) {
    const clarity = CLARITY.exec(t)?.[1] ?? null;
    const colour = COLOUR_WORD.exec(t)?.[1] ?? null;
    grade = clarity ? (colour ? `${colour}-${clarity}` : clarity) : null;
  }
  return { shape: knownShape(t), grade, certificates: extractCertificates(desc ?? "", { certColumn: false, labGrown }), origin, labGrown };
}

/** Register shape codes (Shp) → family. Unknown codes fall back to the description. */
const SHAPE_CODES: Record<string, string> = {
  RND: "ROUND", OVL: "OVAL", PSH: "PEAR", CUS: "CUSHION", EME: "EMERALD", MQS: "MARQUISE", RAD: "RADIANT",
  PRN: "PRINCESS", TAP: "TAPER", BAG: "BAGUETTE", HRT: "HEART", TRN: "TRILLION", TZS: "TRAPEZOID", TZB: "TRAPEZOID",
  RSC: "ROSECUT", HMN: "HALF MOON", OCT: "OCTAGON", KTE: "KITE",
};
/** StnType codes of gemstones — on the packing list they are colour-stone rows. */
const GEM_TYPES = new Set(["SAP", "RUB", "EME", "AMY", "PER", "OPL", "GAR", "TOP", "TAN", "TOU", "CIT", "GEM"]);
const LAB_TYPES = new Set(["LGD", "LGF"]);
/** Col codes printed as a word ("WHITE-SI3", as EXP615 does); D, E, F… print as is. */
const COLOUR_CODES: Record<string, string> = { TW: "WHITE", WH: "WHITE", WHT: "WHITE", OW: "OFF WHITE", BR: "BROWN", TLB: "BROWN", YLO: "YELLOW" };

/** A memo line's stone: from the register's columns where it has them (its Cla
 *  wins over the description — W090246 reads "SI2" but Cla is SI3, and EXP615
 *  printed WHITE-SI3), else from the description (memo returns). */
export function describeLine(l: StoneMemoLine): StoneDesc {
  const fromDesc = parseStoneDesc(l.desc, l.item);
  if (!l.stone_type && !l.shape_code && !l.clarity && !l.certificate) return fromDesc;
  if (l.stone_type && GEM_TYPES.has(l.stone_type)) return { shape: "COLOR STONE", grade: null, certificates: [], origin: null, labGrown: false };
  const labGrown = l.stone_type ? LAB_TYPES.has(l.stone_type) : fromDesc.labGrown;
  const shape = (l.shape_code && SHAPE_CODES[l.shape_code]) || fromDesc.shape;
  let grade = fromDesc.grade;
  if (l.clarity) {
    const c = l.colour ?? "";
    const word = /^[D-Z](-[D-Z])?$/.test(c) ? c : COLOUR_CODES[c] ?? COLOUR_WORD.exec(l.desc.toUpperCase())?.[1] ?? c;
    grade = word ? `${word}-${l.clarity}` : l.clarity;
  }
  const certificates = l.certificate ? extractCertificates(l.certificate, { certColumn: true, labGrown }) : fromDesc.certificates;
  return { shape, grade, certificates, origin: fromDesc.origin, labGrown };
}

/** A shape family the packing list may file under its neighbour. */
const NEAR: Record<string, string> = { TAPER: "BAGUETTE", BAGUETTE: "TAPER" };

// ── pairing memo lines with studding rows ────────────────────────────────────

export interface StoneMemoSummary {
  files: string[];
  lines: number;
  /** Pieces whose job has memo lines. */
  matched: number;
  /** Pieces with stones but no memo line for their job — priced by hand. */
  unmatched: string[];
  rates: number;
  certificates: number;
  grades: number;
  origins: number;
  /** Rows split because the memo prices them at more than one price. */
  splits: number;
  /** Memo jobs that aren't on any loaded piece (the first few): "5343-CJ0010: 4 lines, 1.41 ct (SA180149)". */
  spare: string[];
  /** How many memo jobs aren't on any loaded piece — the register holds every job sent to Swan. */
  spare_jobs: number;
  /** Pieces with a note to look at. */
  toCheck: number;
}

interface Line { l: StoneMemoLine; d: StoneDesc }

const key = (s: string | null | undefined) => (s ?? "").trim().toUpperCase().replace(/\s+/g, "");
/** Carats agree when they round to the same hundredth (both sides print 2 dp). */
const TOL = 0.005;
/** Pairing a memo line with one of several rows of a shape allows a hundredth. */
const PAIR_TOL = 0.011;
const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), new Decimal(0));
const ct = (d: Decimal) => d.toFixed(2);
const usd = (d: Decimal) => d.toFixed(2);
const certDigits = (c: string) => c.replace(/\D/g, "");
const ref = (x: Line) => `${x.l.memo} ${x.l.item}`.trim();
/** The one value every line agrees on, else null. */
function same<T>(xs: T[]): T | null {
  const s = [...new Set(xs.map((x) => JSON.stringify(x)))];
  return s.length === 1 ? (JSON.parse(s[0]) as T) : null;
}

/** Split `total` pieces across rows in proportion to `weights` (largest
 *  remainder), every row at least 1. null when there are fewer pieces than rows. */
function allocate(total: number, weights: number[]): number[] | null {
  if (total < weights.length) return null;
  const w = sum(weights.map((x) => new Decimal(x))).toNumber();
  const raw = weights.map((x) => (w > 0 ? (total * x) / w : total / weights.length));
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  for (let i = 0; i < out.length; i++) {
    while (out[i] < 1) {
      const big = out.indexOf(Math.max(...out));
      out[big]--; out[i]++;
    }
  }
  return out;
}

interface Counts { rates: number; certificates: number; grades: number; origins: number; splits: number }

/** Fill one studding row from the memo lines paired with it. */
function fillRow(row: DiamondDetail, xs: Line[], notes: string[], n: Counts): DiamondDetail[] {
  const shape = row.shape;
  const total = sum(xs.map((x) => x.l.cts));
  const memoPcs = xs.every((x) => x.l.pcs !== null && !x.l.pcs_estimated) ? xs.reduce((a, x) => a + (x.l.pcs ?? 0), 0) : null;
  const ctsOk = total.minus(row.cts).abs().toNumber() <= TOL;
  const pcsOk = memoPcs === null || memoPcs === row.pcs;
  const rates = [...new Set(xs.map((x) => x.l.rate.toString()))].map((r) => new Decimal(r));
  const grade = same(xs.map((x) => x.d.grade));
  const origin = same(xs.map((x) => x.d.origin));
  const certs = xs.length === 1 ? xs[0].d.certificates : [];
  const memos = [...new Set(xs.map(ref))].join(", ");
  const lineList = xs.map((x) => `${ct(x.l.cts)} ct @ ${usd(x.l.rate)}`).join(" + ");

  const fillText = (out: DiamondDetail) => {
    if (grade && !out.color_clarity) { out.color_clarity = grade; n.grades++; }
    if (origin && !out.origin) { out.origin = origin; n.origins++; }
    if (certs.length === 1 && row.pcs === 1) {
      if (!out.certificate_no) { out.certificate_no = certs[0]; n.certificates++; }
      else if (certDigits(out.certificate_no) !== certDigits(certs[0])) {
        notes.push(`${shape}: certificate ${out.certificate_no} here, the memo (${memos}) says ${certs[0]}.`);
      }
    }
    if (certs.length > 1) notes.push(`${shape}: the memo line lists ${certs.length} certificates (${certs.join(", ")}) — type the right one.`);
  };

  if (row.rate_usd_per_ct) {
    const out = { ...row };
    fillText(out);
    if (rates.length === 1 && !rates[0].eq(row.rate_usd_per_ct)) {
      notes.push(`${shape}: rate ${usd(row.rate_usd_per_ct)} was already typed; the memo (${memos}) says ${usd(rates[0])}. Kept ${usd(row.rate_usd_per_ct)}.`);
    }
    return [out];
  }

  if (rates.length === 1) {
    const out: DiamondDetail = { ...row, rate_usd_per_ct: rates[0], memo_ref: memos };
    n.rates++;
    fillText(out);
    if (!ctsOk || !pcsOk) {
      notes.push(`${shape}: the memo has ${memoPcs !== null ? `${memoPcs} pcs / ` : ""}${ct(total)} ct (${lineList}), the packing list `
        + `${row.pcs} pcs / ${ct(row.cts)} ct. Rate ${usd(rates[0])} filled — check the stones.`);
    }
    return [out];
  }

  if (!ctsOk) {
    notes.push(`${shape} ${row.pcs} pcs / ${ct(row.cts)} ct: the memo prices ${ct(total)} ct at different prices (${lineList}) — carats don't agree, so price it by hand.`);
    return [row];
  }

  const known = xs.every((x) => x.l.pcs !== null);
  const exact = known && !xs.some((x) => x.l.pcs_estimated) && xs.reduce((a, x) => a + (x.l.pcs ?? 0), 0) === row.pcs;
  const pcs = exact ? xs.map((x) => x.l.pcs!) : allocate(row.pcs, xs.map((x) => x.l.pcs ?? x.l.cts.toNumber()));
  if (!pcs) {
    // Fewer pieces than prices: one row at the weighted average.
    const avg = sum(xs.map((x) => x.l.cts.times(x.l.rate))).div(total).toDecimalPlaces(2);
    const out: DiamondDetail = { ...row, rate_usd_per_ct: avg, memo_ref: memos };
    n.rates++;
    fillText(out);
    notes.push(`${shape}: the memo prices it at ${lineList}; ${row.pcs} pcs can't be split that many ways, so it carries the average ${usd(avg)}/ct.`);
    return [out];
  }
  const rows: DiamondDetail[] = xs.map((x, k) => ({
    shape, pcs: pcs[k],
    // The last row takes the rounding so the split still adds up to the packing list (V4).
    cts: k === xs.length - 1 ? row.cts.minus(sum(xs.slice(0, -1).map((y) => y.l.cts))) : x.l.cts,
    rate_usd_per_ct: x.l.rate,
    color_clarity: row.color_clarity ?? x.d.grade,
    origin: row.origin ?? x.d.origin,
    certificate_no: null,
    memo_ref: ref(x),
  }));
  n.splits++;
  n.rates += rows.length;
  n.grades += rows.filter((r, k) => r.color_clarity && !row.color_clarity && xs[k].d.grade).length;
  n.origins += rows.filter((r, k) => r.origin && !row.origin && xs[k].d.origin).length;
  notes.push(`Split ${shape} ${row.pcs} pcs / ${ct(row.cts)} ct into ${rows.length} rows, one per memo price (${rates.map(usd).join(" / ")}).`
    + (exact ? "" : " Pieces per row are worked out from the memo — check them."));
  return rows;
}

/** Look every piece's job up in the memo and price its studding rows.
 *  Returns new piece objects; never overwrites a typed rate. */
export function applyStoneMemo(pieces: Piece[], lines: StoneMemoLine[]): { pieces: Piece[]; summary: StoneMemoSummary } {
  // The same memo line in two downloads counts once.
  const seen = new Set<string>();
  const uniq = lines.filter((l) => {
    const k = [l.memo, l.pos, l.item, l.job, l.cts.toString()].join("|");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const byJob = new Map<string, Line[]>();
  for (const l of uniq) {
    const k = key(l.job);
    if (k) byJob.set(k, [...(byJob.get(k) ?? []), { l, d: describeLine(l) }]);
  }
  const summary: StoneMemoSummary = {
    files: [...new Set(uniq.map((l) => l.file))], lines: uniq.length, matched: 0, unmatched: [],
    rates: 0, certificates: 0, grades: 0, origins: 0, splits: 0, spare: [], spare_jobs: 0, toCheck: 0,
  };
  const used = new Set<string>();

  const out = pieces.map((p): Piece => {
    const po = key(p.cust_po);
    // "6930-PD" on the packing list is job 6930 in the stock system.
    const job = po && !byJob.has(po) && byJob.has(po.replace(/-?PD$/, "")) ? po.replace(/-?PD$/, "") : po;
    const mine = job ? byJob.get(job) ?? [] : [];
    if (!mine.length) {
      if (!p.diamonds.length) return p;
      summary.unmatched.push(p.cust_po ? `${p.cust_style_no} (job ${p.cust_po})` : p.cust_style_no || p.stock_no);
      const why = job ? `No stone-memo line has job ${p.cust_po} — type the USD/ct rates.` : "No Cust PO (job no.) to look up in the stone memo.";
      return { ...p, memo: { found: false, notes: [why] } };
    }
    used.add(job);
    summary.matched++;
    const notes: string[] = [];
    const n: Counts = { rates: 0, certificates: 0, grades: 0, origins: 0, splits: 0 };

    const lab = mine.some((x) => x.d.labGrown);
    const natural = mine.some((x) => !x.d.labGrown);
    if (p.jewellery_type === "gold_studded_diamond" && lab && !natural) notes.push("The memo's stones are lab-grown (LG…), the packing list says natural diamonds.");
    if (p.jewellery_type === "gold_studded_lgd" && natural && !lab) notes.push("The memo's stones are natural, the packing list says lab-grown.");

    // Pair lines with rows, shape by shape.
    const plan = new Map<number, Line[]>();
    const byShape = new Map<string, Line[]>();
    for (const x of mine) byShape.set(x.d.shape ?? "?", [...(byShape.get(x.d.shape ?? "?") ?? []), x]);
    for (const [fam, xs] of byShape) {
      let idxs = p.diamonds.map((_, i) => i).filter((i) => shapeFamily(p.diamonds[i].shape) === fam);
      if (!idxs.length && NEAR[fam]) idxs = p.diamonds.map((_, i) => i).filter((i) => shapeFamily(p.diamonds[i].shape) === NEAR[fam]);
      const what = xs.map((x) => `${x.l.desc} ${ct(x.l.cts)} ct`).join("; ");
      if (fam === "?" || !idxs.length) {
        notes.push(`The memo has ${what} for this job, but there's no ${fam === "?" ? "row for that shape" : `${fam} row`} here — price it by hand.`);
        continue;
      }
      if (idxs.length === 1) { plan.set(idxs[0], xs); continue; }
      // Several rows of one shape (a centre stone split from its side stones):
      // each line goes to the one row with its pieces and carats; the rest to the last free row.
      let free = [...idxs];
      const rest: Line[] = [];
      for (const x of xs) {
        const hit = free.filter((i) => p.diamonds[i].pcs === x.l.pcs && p.diamonds[i].cts.minus(x.l.cts).abs().toNumber() <= PAIR_TOL);
        if (hit.length === 1) { plan.set(hit[0], [x]); free = free.filter((i) => i !== hit[0]); }
        else rest.push(x);
      }
      if (rest.length && free.length === 1) plan.set(free[0], rest);
      else if (rest.length) notes.push(`The memo's ${fam} lines (${rest.map((x) => `${ct(x.l.cts)} ct`).join(", ")}) don't match one ${fam} row here — price them by hand.`);
    }

    const diamonds = p.diamonds.flatMap((d, i) => (plan.has(i) ? fillRow(d, plan.get(i)!, notes, n) : [d]));
    const open = [...new Set(mine.filter((x) => x.l.open).map((x) => x.l.memo))];
    if (open.length) {
      notes.push(`Memo ${open.join(", ")} isn't booked back yet in the stock system — priced from the carats issued. Return it once the piece ships.`);
    }
    summary.rates += n.rates;
    summary.certificates += n.certificates;
    summary.grades += n.grades;
    summary.origins += n.origins;
    summary.splits += n.splits;
    if (notes.length) summary.toCheck++;
    const match: StoneMemoMatch = {
      found: true, job: mine[0].l.job, lines: mine.map((x) => `${x.l.memo}/${x.l.pos}`), filled_rates: n.rates, notes,
    };
    return { ...p, diamonds, memo: match };
  });

  for (const [job, xs] of byJob) {
    if (used.has(job)) continue;
    summary.spare_jobs++;
    if (summary.spare.length >= 5) continue;
    const memos = [...new Set(xs.map((x) => x.l.memo))].join(", ");
    summary.spare.push(`${xs[0].l.job}: ${xs.length} line${xs.length === 1 ? "" : "s"}, ${ct(sum(xs.map((x) => x.l.cts)))} ct (${memos})`);
  }
  return { pieces: out, summary };
}
