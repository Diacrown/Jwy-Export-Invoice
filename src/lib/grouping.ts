/** Group pieces into lots the way the manual workbooks do.
 *
 * Key = (KT number, jewellery type, semi-mount). Colour is NOT part of the
 * key and 18K / 18K-PD share a lot: EXP535 lot 2 holds 18K-PD Y-W, 18K-PD W
 * and plain 18K Y pieces as "18 KT YELLOW & WHITE GOLD …". Labour rate is
 * still chosen per piece (PD ₹2,000 vs ₹1,275) unless the clerk sets one for
 * the whole lot.
 *
 * Wastage per lot = min(default, HSN max for the lot's mode): handcrafted
 * mounting lots print 2 % while studded lots print 4 % (EXP535 lot 3, EXP553
 * lot 2, EXP573). A mechanized lot's ceiling is lower (HSN norms PDF: studded
 * 2.8 %, plain 0.9 %, mounting 0.4 %). The clerk may set the wastage per lot.
 */
import Decimal from "decimal.js";
import type { HsnEntry, JewelleryType, Lot, LotMode, LotSetting, Piece } from "../types";
import { ktNumber, lotColor, lotDescription } from "./mappings";

/** "Maximum Wastage % — Mechanized" from the HSN norms PDF (ITC-HS, 04.02.2025),
 *  used until the HSN table carries its own column. */
export const MECHANIZED_MAX_WASTAGE: Record<JewelleryType, number> = {
  gold_plain: 0.009,
  gold_mounting: 0.004,
  gold_studded_diamond: 0.028,
  gold_studded_lgd: 0.028,
  gold_studded_colorstone: 0.028,
};

/** The wastage ceiling for a lot made this way. */
export function maxWastage(hsn: HsnEntry, mode: LotMode): Decimal {
  if (mode === "mechanized") return new Decimal(hsn.max_wastage_mechanized ?? MECHANIZED_MAX_WASTAGE[hsn.jewellery_type] ?? 0);
  return new Decimal(hsn.max_wastage_handcrafted);
}

export function lotWastagePct(hsn: HsnEntry, defaultWastagePct: Decimal, override?: Decimal | null, mode: LotMode = "handcrafted"): Decimal {
  if (override) return override;
  return Decimal.min(defaultWastagePct, maxWastage(hsn, mode));
}

/** The lot a piece belongs to. */
export function lotKey(p: Pick<Piece, "kt" | "jewellery_type" | "semi_mount">): string {
  return `${ktNumber(p.kt)}|${p.jewellery_type}|${p.semi_mount ? "semi" : ""}`;
}

export function groupPiecesIntoLots(
  pieces: Piece[],
  hsnTable: Record<JewelleryType, HsnEntry>,
  defaultWastagePct: Decimal,
  wastageOverride?: Decimal | null,
  lotSettings: Record<string, LotSetting> = {},
): Lot[] {
  const buckets = new Map<string, { pieces: Piece[]; kt: string; jtype: JewelleryType; semi: boolean }>();
  for (const p of pieces) {
    const k = lotKey(p);
    const b = buckets.get(k);
    if (b) b.pieces.push(p);
    else buckets.set(k, { pieces: [p], kt: String(ktNumber(p.kt)), jtype: p.jewellery_type, semi: p.semi_mount });
  }
  const lots: Lot[] = [];
  let lotNo = 1;
  for (const [key, { pieces: ps, kt, jtype, semi }] of buckets) {
    const hsn = hsnTable[jtype];
    if (!hsn) throw new Error(`HSN table has no row for '${jtype}'. Add it in Settings → HSN table.`);
    const set = lotSettings[key] ?? {};
    const mode: LotMode = set.mode ?? "handcrafted";
    const labour = set.labour_rate_inr_per_gm ?? null;
    const color = lotColor(ps.map((p) => p.color));
    lots.push({
      lot_no: lotNo++,
      key,
      mode,
      labour_rate_inr_per_gm: labour,
      kt,
      color,
      jewellery_type: jtype,
      semi_mount: semi,
      hsn_code: hsn.code,
      description: lotDescription(kt, color, hsn.description_tail, semi),
      // A lot-wide labour rate replaces every piece's own rate (packing-list Labour column or Settings).
      pieces: labour ? ps.map((p) => ({ ...p, labour_rate_inr_per_gm: labour })) : ps,
      wastage_pct: set.wastage_pct ?? lotWastagePct(hsn, defaultWastagePct, wastageOverride, mode),
    });
  }
  return lots;
}
