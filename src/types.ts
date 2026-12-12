/** Domain types — mirror the Python module, in TypeScript.
 *
 * We use `decimal.js` for anything that must stay exact (money, weights).
 * Pydantic models from the Python side map to the interfaces here one-for-one.
 */
import type Decimal from "decimal.js";

export type JewelleryType =
  | "gold_plain"
  | "gold_mounting"
  | "gold_studded_diamond"
  | "gold_studded_lgd"
  | "gold_studded_colorstone";

export type InvoiceStatus = "draft" | "generated" | "shipped" | "void";

/** Free text in the manual workbook's "DIA DETAILS" column (CUSTOMS PL!Y).
 *  Seen values: MINED, LGD001-CVD, LGD002-HPHT, SEMI-PRECIOUS STONE. */
export type DiamondOrigin = string;

/** One studding row on one piece (one shape). A piece can carry many.
 *  Coloured / semi-precious stones are also carried here — the manual
 *  workbook puts them in the same diamond columns (EXP570 lot 3). */
export interface DiamondDetail {
  shape: string;
  pcs: number;
  cts: Decimal;
  certificate_no?: string | null;
  origin?: DiamondOrigin | null;
  color_clarity?: string | null;
  rate_usd_per_ct?: Decimal | null;
  /** Set when the rate came from a stone memo: "SA180166 LGW306420". Display only. */
  memo_ref?: string | null;
}

/** One line of a stone memo-return report ("AR180110.xlsx") from the diamond
 *  stock system: stones issued to Swan on memo, coming back set in the finished
 *  pieces. Ref No is the job number — the packing list's Cust PO. */
export interface StoneMemoLine {
  file: string;
  memo: string;          // "SA180166"
  pos: string;           // line on the memo
  date: string;          // as shown, "10/28/26"
  /** "SS" single stone, "PP" parcel. */
  kind: string;
  item: string;          // stock code, "LGW306420" (LG… = lab-grown)
  desc: string;          // "Oval Brilliant Cut D VS1 IGI (LG847601174) (LGD001 -CVD)"
  job: string;           // Ref No
  /** Carats that came back (Ret Units). */
  cts: Decimal;
  /** Pieces: the memo line's pieces when all of it came back, else pro rata. */
  pcs: number | null;
  pcs_estimated: boolean;
  /** USD per carat (Price / QPrice). */
  rate: Decimal;
  amount: Decimal;
  // The memo register carries these as columns; a memo return only in `desc`.
  /** StnType: WHD natural, LGD lab-grown, LGF / FCD / BRD fancy, SAP / RUB / EME… gemstones. */
  stone_type?: string;
  /** Shp: RND, OVL, PSH, CUS, TAP, EME, MQS, RAD, PRN, BAG… */
  shape_code?: string;
  /** Col: D, E, TW (top white), WH, OW, C6, YLO… */
  colour?: string;
  /** Cla: VS1, SI3, I1… (wins over the clarity in the description). */
  clarity?: string;
  /** Lab + Cert#: "IGI LG847601174", "GIA 1558888345". */
  certificate?: string;
  /** Not booked back yet (Ret 0): the carats are what was issued. */
  open?: boolean;
}

/** What the stone memo did to one piece. */
export interface StoneMemoMatch {
  found: boolean;
  job?: string;
  /** "SA180166/3" for every memo line used on this piece. */
  lines?: string[];
  filled_rates?: number;
  notes?: string[];
}

/** Legacy stone columns (CUSTOMS PL!AE:AJ). Unused by the samples but kept
 *  so the formula chain stays identical to the manual workbook. */
export interface StoneDetail {
  stone_type: string;
  shape?: string | null;
  pcs: number;
  cts: Decimal;
  rate_usd_per_ct?: Decimal | null;
}

/** Row from SJ-50 (or a vendor packing list) → one piece on the invoice. */
export interface Piece {
  stock_no: string;
  cust_po?: string | null;
  cust_style_no: string;
  internal_style_no?: string | null;
  bag_no?: string | null;
  kt_raw: string;
  color_raw: string;
  size?: string | null;
  qty: number;
  gross_wt: Decimal;
  net_wt_raw?: Decimal | null;
  diamond_quality_code?: string | null;
  remarks?: string | null;
  item_category_raw: string;
  /** File + sheet the piece came from, for the Pieces grid. */
  source?: string | null;
  /** Packing-list "Region" / "Loc" (M / B / S). Display only: EXP615 (B-JEW)
   *  carries M, B and S pieces on one invoice. */
  region?: string | null;
  /** The packing list's second "Category" column — "Lab Studded", "Lab Semi",
   *  "Mount", "Mined Studded", "Semi-Mined", "Gemstone Semi"… When present it
   *  decides jewellery type and semi-mount (EXP615: remark "MINED SEMI" under
   *  category "Mined Studded" was NOT treated as semi-mount). */
  product_category?: string | null;
  /** Packing-list "Labour" column ("2000/gm") in ₹/g. Beats the Settings rate. */
  labour_rate_inr_per_gm?: Decimal | null;
  /** true when the file had no Stock No. column and one was made up. */
  synthetic_stock?: boolean;

  // Normalized
  item: string;
  kt: string;              // '9' | '14' | '18' | '18-PD'
  color: string;
  jewellery_type: JewelleryType;
  /** "SEMI" in remarks → printed as "… SEMI-MOUNTING JEWELLERY …", own lot. */
  semi_mount: boolean;

  diamonds: DiamondDetail[];
  stones: StoneDetail[];
  /** Studding totals as read from the packing list. The clerk may split a
   *  row by sieve size (EXP546), but the totals must still match (V4). */
  studding_raw_pcs?: number;
  studding_raw_cts?: Decimal;

  // Per-piece tuning (gap §3.E). null/undefined = derive.
  base_gold_lock_usd?: Decimal | null;
  fixed_addon_usd?: Decimal | null;

  /** What the Main File's "Main WS" row says about this piece. undefined = no
   *  main file loaded; `found: false` = loaded but no row for this piece. */
  main_ws?: MainWsMatch;
  /** Built from the Main File's Invoice Feed, not Swan's packing list: the
   *  weights are typed by hand and the stone rows come from Main WS. */
  from_main_file?: boolean;
  /** What the stone memo (AR… report) filled on this piece. undefined = no memo loaded. */
  memo?: StoneMemoMatch;
}

/** One row of the Main File's "Main WS" production tracker (only the columns
 *  the invoice can use). Hand-typed, so every field is raw text. */
export interface MainWsRow {
  /** 1-based row number in the sheet, for "see row 812". */
  row: number;
  customer: string;
  loc: string;
  ship_to: string;
  job_no: string;
  item_no: string;
  style_code: string;
  status: string;
  vendor: string;
  ship_date: string;
  /** "Center Diam Details" / "Side Diam Details": "1/2.50", "16/0.22". */
  centre: string;
  side: string;
  /** "LGD", "Mined", "Color+Mined", "LGD Semi", "Mount"… */
  mined_or_lab: string;
  /** "Shape Col/Clarity": "Oval D/VS1", "Long Radiant D/VS1", "D VS1". */
  shape_grade: string;
  /** Every "Cert No." cell, then every "Remarks" cell (certificates turn up in both). */
  cert_cells: string[];
  remark_cells: string[];
  /** Only on rows of the "Invoice Feed" tab built by apps-script/InvoiceFeed.gs. */
  feed?: MainFeedRow;
}

/** The extra columns of an Invoice Feed row — text as it is in the sheet. */
export interface MainFeedRow {
  item: string;          // "RING"
  size: string;          // "M(UK)"
  qty: string;
  kt: string;            // "18K", "18K-PD"
  colour: string;        // "Y", "Y-W"
  centre_shape: string;  // "Marquise"
  side: string;          // "4/0.26 4/0.47"
  gross_wt: string;      // typed in the sheet, or blank
  net_wt: string;
  stone_details: string;
  stone_source: string;
  qc_date: string;
  remarks: string;
}

export interface MainWsMatch {
  found: boolean;
  /** How the row was found: the packing list's Cust PO = JobNo, or the style no. */
  by?: "job" | "style";
  row?: number;
  customer?: string;
  ship_to?: string;
  job_no?: string;
  item_no?: string;
  status?: string;
  mined_or_lab?: string;
  centre?: string;
  side?: string;
  shape?: string | null;
  /** Normalised to the manual workbook's "D-VS1". */
  grade?: string | null;
  /** Normalised to the manual workbook's "IGI-LG830606356". */
  certificates?: string[];
  /** Index of the studding row the centre stone was matched to. */
  centre_row?: number | null;
  filled_certificate?: boolean;
  filled_grade?: boolean;
  /** Plain-language reason something was not filled, or a disagreement worth a look. */
  notes?: string[];
}

/** Every intermediate the manual CUSTOMS PL row shows, column letters noted. */
export interface PieceCalc {
  net_wt: Decimal;            // K
  wastage_pct: Decimal;       // L
  wastage_wt: Decimal;        // M
  net_plus_wastage: Decimal;  // N
  gold_rate_per_gm: Decimal;  // O
  gold_value: Decimal;        // P
  diamond_value: Decimal;     // Σ AD
  stone_value: Decimal;       // Σ AJ
  base_lock: Decimal;         // AR
  base_lock_auto: boolean;    // true = derived from net × touch × rate
  base_lock_rounded: boolean; // derived value rounded to 2 dp (EXP570/615) vs full precision (EXP535)
  base_lock_net_wt: Decimal;  // round(SJ-50 net, 2) used in the derivation
  base_lock_touch: Decimal;
  residual: Decimal;          // AS = P − AR
  labour_rate_inr: Decimal;   // AT
  labour_fx: Decimal;         // AU
  labour_usd_per_gm: Decimal; // AV
  labour_cost: Decimal;       // AW
  addon: Decimal;             // AZ
  mfg_unrounded: Decimal;     // BA
  mfg: Decimal;               // AK = ROUND(BA, 2)
  total: Decimal;             // AL
}

export interface LotTotals {
  gross_wt: Decimal;
  net_wt: Decimal;
  wastage_wt: Decimal;
  gold_value_usd: Decimal;
  diamond_value_usd: Decimal;
  stone_value_usd: Decimal;
  mfg_cost_usd: Decimal;
  total_usd: Decimal;
  value_addition_ratio: Decimal;
}

/** How a lot's pieces were made: printed in the lot block (HANDCRAFTED /
 *  MECHANIZED) and it sets the lot's wastage ceiling (HSN norms PDF). */
export type LotMode = "handcrafted" | "mechanized";

/** What the clerk set for one lot on the Details step. Unset = automatic. */
export interface LotSetting {
  mode?: LotMode;
  /** Wastage as a fraction (0.04). */
  wastage_pct?: Decimal | null;
  /** ₹/g for every piece of the lot, in place of each piece's own rate. */
  labour_rate_inr_per_gm?: Decimal | null;
}

export interface Lot {
  lot_no: number;
  /** Stable grouping key "18|gold_studded_lgd|" — lot settings are kept by it. */
  key: string;
  mode: LotMode;
  /** The lot-wide labour rate, when the clerk set one (it is also on each piece). */
  labour_rate_inr_per_gm?: Decimal | null;
  /** KT number only ('9' | '14' | '18') — 18K and 18K-PD share a lot. */
  kt: string;
  color: string;
  jewellery_type: JewelleryType;
  semi_mount: boolean;
  hsn_code: string;
  description: string;
  pieces: Piece[];
  wastage_pct: Decimal;
  totals?: LotTotals;
  /** Aligned with `pieces`. Filled by computeLotTotals. */
  piece_calcs?: PieceCalc[];
}

/** Everything the clerk fills on the per-invoice form. */
export interface PerInvoiceInputs {
  invoice_number: string;        // 'EXP570/2026-27'
  invoice_date: string;          // ISO yyyy-mm-dd
  buyer_id: string;              // uuid from buyers
  bank_id: string;               // uuid from banks
  pre_carriage_id?: string;
  flight_mode_id?: string;
  port_of_loading_id?: string;
  terms_id?: string;
  preferential_agreement_id?: string;

  // Resolved display text for the lookups above (what prints on the invoice)
  pre_carriage_text?: string;
  flight_mode_text?: string;
  port_of_loading_text?: string;
  terms_text?: string;
  preferential_agreement_text?: string;

  // overrides (free-text that beats the lookup choice)
  terms_override?: string;
  preferential_agreement_override?: string;
  flight_mode_override?: string;

  // rates
  gold_rate_usd_per_troy_oz: Decimal;
  gold_purity: Decimal;
  gold_purchase_party: string;
  gold_purchase_invoice_no: string;
  gold_purchase_date: string;
  gold_opening_stock_gm?: Decimal | null;
  inr_usd_rate: Decimal;
  /** CUSTOMS PL!AU — the FX used to convert labour INR → USD. The manual
   *  workbooks often carry a different value from the invoice FX. */
  labour_inr_usd_rate: Decimal;
  /** Round the derived AR to 2 dp. EXP570/573/602/615 typed AR at 2 dp;
   *  EXP535/546/553 kept full precision. Changes MFG by at most a cent. */
  round_base_lock_2dp?: boolean;
  /** USD per gram of pure gold used for the AR base-gold lock. */
  base_gold_rate_usd_per_gm: Decimal;

  // packaging
  package_gross_wt_kg: Decimal;
  container_number: number;
  buyer_order_no?: string | null;
  buyer_order_date?: string | null;

  // optional overrides
  wastage_pct_override?: Decimal | null;
  discount_usd: Decimal;
  freight_usd: Decimal;
  insurance_usd: Decimal;
  commission_usd: Decimal;
}

export interface ValidationFinding {
  code: string;
  severity: "hard" | "soft";
  passed: boolean;
  message: string;
  detail?: unknown;
}

export interface ValidationReport {
  findings: ValidationFinding[];
}

/** Shape of a buyer / bank / etc. loaded from Supabase for dropdowns. */
export interface LookupRow {
  id: string;
  name: string;
}

export interface Buyer {
  id: string;
  display_index: number;
  name: string;
  address: string;
  city: string;
  country: string;
  default_terms: string;
  default_preferential_agreement: string | null;
}

export interface Bank {
  id: string;
  display_index: number;
  name: string;
  ad_code: string;
  account_no: string;
  swift: string;
  ifsc: string;
  address?: string | null;
}

export interface HsnEntry {
  jewellery_type: JewelleryType;
  code: string;
  description_tail: string;
  max_wastage_handcrafted: number;
  /** Not in the database yet — lib/grouping.ts falls back to the HSN norms PDF. */
  max_wastage_mechanized?: number;
  min_value_addition: number;
}

export interface AppSettings {
  exporter_name: string;
  exporter_address: string;
  iec_no: string;
  pan: string;
  gstin: string;
  state_code: number;
  state_name: string;
  district_code: number;
  district_name: string;
  signatory_block_1: string;
  signatory_block_2: string;
  signatory_name: string;
  lut_arn_number: string;
  lut_arn_date: string;
  insurance_wording: string;
  container_prefix: string;
  tin_box_text: string;
  handcrafted_text: string;
  mfg_fixed_addon_usd: number;
  default_wastage_pct: number;
  /** AR base-gold lock rate (USD/g pure) = invoice gold rate (USD/oz) × this
   *  ratio, rounded to 3 dp. 0.0321199 reproduces EXP535 (139.395) and EXP615 (135.176). */
  base_gold_lock_ratio: number;
  /** AR base-gold lock: purity factor per KT number (manual: 9→.385, 14→.595, 18→.76). */
  kt_touch: Record<string, number>;
  payment_instructions: string[];
  declarations: string[];
}

/** One prior use of a gold purchase, for the PURCHASE DETAILS block. */
export interface GoldDrawdown {
  exp_number: string;
  exp_date: string;
  quantity_gm: number;
}
