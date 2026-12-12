/** Step 3 — everything the packing list doesn't carry: buyer, bank, gold, exchange rates, lots, package. */
import type { ReactNode } from "react";
import Decimal from "decimal.js";
import { ChevronRight, Coins, FileText, Layers, Package, Plane, Repeat, SlidersHorizontal } from "lucide-react";

import type { AppSettings, HsnEntry, JewelleryType, Lot, LotMode } from "../../types";
import { lotWastagePct, maxWastage } from "../../lib/grouping";
import type { LookupOption } from "../../storage/lookups";
import type { BuyerSuggestion } from "../../lib/mainws";
import { Dropdown } from "../Dropdown";
import { Callout, Card, Field } from "../ui";
import { ADVANCED_FIELDS, blankLot, lotFormErrors, type FormErrors, type FormState, type LotForm } from "./form";

const LABELS: Partial<Record<keyof FormState, string>> = {
  invoice_number: "Invoice number", invoice_date: "Invoice date", buyer_id: "Buyer", bank_id: "Bank",
  gold_rate_usd_per_troy_oz: "Gold rate", gold_purity: "Gold purity", gold_purchase_invoice_no: "Gold purchase invoice",
  gold_opening_stock_gm: "Opening stock", inr_usd_rate: "Invoice exchange rate", labour_inr_usd_rate: "Labour exchange rate",
  base_gold_rate_usd_per_gm: "Base-lock rate", package_gross_wt_kg: "Package weight", wastage_pct_override: "Wastage override",
  freight_usd: "Freight", insurance_usd: "Insurance", discount_usd: "Discount", commission_usd: "Commission",
  lots: "Lot settings",
};

const pctText = (d: Decimal) => d.mul(100).toDecimalPlaces(2).toString();

/** One row per lot: handcrafted or mechanized, wastage % and a lot-wide labour rate. */
function LotsCard(props: {
  lots: Lot[]; form: FormState; setForm: (f: FormState) => void;
  hsnTable: Record<JewelleryType, HsnEntry> | null; defaultWastagePct: Decimal | null;
}) {
  const { lots, form, setForm, hsnTable, defaultWastagePct } = props;
  const errs = lotFormErrors(form.lots);
  const get = (key: string): LotForm => form.lots[key] ?? blankLot();
  const set = (key: string, patch: Partial<LotForm>) => setForm({ ...form, lots: { ...form.lots, [key]: { ...get(key), ...patch } } });
  function labourToAll(key: string) {
    const rate = get(key).labour;
    const next = { ...form.lots };
    for (const l of lots) next[l.key] = { ...(next[l.key] ?? blankLot()), labour: rate };
    setForm({ ...form, lots: next });
  }
  return (
    <Card icon={Layers} title="Lots"
          desc={<>How each lot was made, its wastage and its labour rate. Blank wastage = the HSN norm; blank labour = each piece&apos;s own rate (Swan&apos;s Labour column, else Settings).</>}>
      {lots.length === 0 ? <p className="hint">Include pieces on the Pieces step to see the lots.</p> : (
        <div className="table-wrap cards lots">
          <table>
            <thead>
              <tr><th>Lot</th><th>Description</th><th className="num">Pcs</th><th>Made</th><th className="num">Wastage</th><th className="num">Labour</th></tr>
            </thead>
            <tbody>
              {lots.map((l) => {
                const f = get(l.key);
                const hsn = hsnTable?.[l.jewellery_type];
                const cap = hsn ? maxWastage(hsn, f.mode) : null;
                const auto = hsn && defaultWastagePct ? lotWastagePct(hsn, defaultWastagePct, null, f.mode) : null;
                const typed = Number(f.wastage);
                const over = cap && f.wastage.trim() && !errs[l.key]?.wastage && typed / 100 > cap.toNumber();
                return (
                  <tr key={l.key}>
                    <td data-label="Lot" className="strong">{l.lot_no}</td>
                    <td data-label="Description" className="wrap">{l.description}</td>
                    <td data-label="Pcs" className="num">{l.pieces.reduce((a, p) => a + p.qty, 0)}</td>
                    <td data-label="Made">
                      <select value={f.mode} aria-label={`Lot ${l.lot_no} made`} onChange={(e) => set(l.key, { mode: e.target.value as LotMode })}>
                        <option value="handcrafted">Handcrafted</option>
                        <option value="mechanized">Mechanized</option>
                      </select>
                    </td>
                    <td data-label="Wastage" className="num">
                      <div className="affix has-suf lot-input">
                        <input inputMode="decimal" value={f.wastage} aria-label={`Lot ${l.lot_no} wastage percent`}
                               className={errs[l.key]?.wastage || over ? "invalid" : undefined}
                               placeholder={auto ? pctText(auto) : "auto"} onChange={(e) => set(l.key, { wastage: e.target.value })} />
                        <span className="suf">%</span>
                      </div>
                      <span className={`lot-hint${errs[l.key]?.wastage || over ? " bad" : ""}`}>
                        {errs[l.key]?.wastage ?? (cap ? `${over ? "Over the " : ""}max ${pctText(cap)}%` : "")}
                      </span>
                    </td>
                    <td data-label="Labour" className="num">
                      <div className="affix has-pre has-suf lot-input">
                        <span className="pre">₹</span>
                        <input inputMode="decimal" value={f.labour} aria-label={`Lot ${l.lot_no} labour rupees per gram`}
                               className={errs[l.key]?.labour ? "invalid" : undefined}
                               placeholder="auto" onChange={(e) => set(l.key, { labour: e.target.value })} />
                        <span className="suf">/g</span>
                      </div>
                      {errs[l.key]?.labour
                        ? <span className="lot-hint bad">{errs[l.key]!.labour}</span>
                        : f.labour.trim() && lots.length > 1 && (
                          <button type="button" className="link-btn lot-hint" onClick={() => labourToAll(l.key)}>Apply ₹{f.labour}/g to all lots</button>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Under the Buyer field: where Main WS says the included pieces ship to. */
function BuyerHint({ hint, buyerId, onUse }: { hint: BuyerSuggestion; buyerId: string | null; onUse: (id: string) => void }) {
  const total = hint.counts.reduce((a, [, n]) => a + n, 0);
  const picked = hint.buyer && buyerId === hint.buyer.id;
  return (
    <span>
      {hint.unanimous
        ? <>Main File: all {total} pieces ship to <strong>{hint.code}</strong>{picked ? " — buyer picked from that." : "."}</>
        : <>Main File ship-to: {hint.counts.map(([c, n]) => `${n} × ${c}`).join(" · ")}. Mixed, so pick the buyer yourself (EXP615 went to Brisbane).</>}
      {hint.unanimous && hint.buyer && !picked && (
        <> <button type="button" className="link-btn" onClick={() => onUse(hint.buyer!.id)}>
          Use {hint.buyer.name} ({hint.buyer.city.toLowerCase()})
        </button></>
      )}
      {hint.unanimous && !hint.buyer && <> No buyer is set up for {hint.code} yet.</>}
    </span>
  );
}

export function DetailsStep(props: {
  form: FormState; setForm: (f: FormState) => void; errors: FormErrors;
  settings: AppSettings | null; autoBaseRate: Decimal | null; lockRatio: number;
  buyerHint: BuyerSuggestion | null;
  lots: Lot[]; hsnTable: Record<JewelleryType, HsnEntry> | null;
}) {
  const { form, setForm, errors, autoBaseRate, lockRatio, buyerHint } = props;
  const defaultWastagePct = props.settings ? new Decimal(props.settings.default_wastage_pct) : null;
  function u<K extends keyof FormState>(k: K, v: FormState[K]) { setForm({ ...form, [k]: v }); }
  function pick(idKey: keyof FormState, textKey?: keyof FormState) {
    return (o: LookupOption | null) => setForm({ ...form, [idKey]: o?.id ?? null, ...(textKey ? { [textKey]: o?.label ?? "" } : {}) });
  }
  const cls = (k: keyof FormState) => (errors[k] ? "invalid" : undefined);

  /** Text input bound to a form key, with optional $ / unit affixes. */
  function input(k: keyof FormState, opts: { placeholder?: string; pre?: string; suf?: string; type?: string; mode?: "decimal" | "numeric" } = {}) {
    const el = (
      <input className={cls(k)} value={form[k] as string} type={opts.type}
             inputMode={opts.mode} placeholder={opts.placeholder} aria-invalid={!!errors[k] || undefined}
             onChange={(e) => u(k, e.target.value as FormState[typeof k])} />
    );
    if (!opts.pre && !opts.suf) return el;
    return (
      <div className={`affix${opts.pre ? " has-pre" : ""}${opts.suf ? " has-suf" : ""}`}>
        {opts.pre && <span className="pre">{opts.pre}</span>}{el}{opts.suf && <span className="suf">{opts.suf}</span>}
      </div>
    );
  }

  const errorKeys = Object.keys(errors) as (keyof FormState)[];
  const advancedOpen = form.base_gold_rate_usd_per_gm.trim() !== ""
    || !form.round_gross_2dp || !form.round_base_lock_2dp || ADVANCED_FIELDS.some((k) => errors[k]);

  return (
    <div className="stack">
      {errorKeys.length > 0 && (
        <Callout tone="bad" title={`${errorKeys.length} field${errorKeys.length === 1 ? " needs" : "s need"} attention`}>
          {errorKeys.map((k) => LABELS[k] ?? k).join(", ")}
        </Callout>
      )}

      <Card icon={FileText} title="Invoice & buyer" desc="Printed in the header of the INVOICE sheet.">
        <div className="fields">
          <Field label="Invoice number" required error={errors.invoice_number}>
            {input("invoice_number", { placeholder: "EXP616/2026-27" })}
          </Field>
          <Field label="Invoice date" required error={errors.invoice_date}>{input("invoice_date", { type: "date" })}</Field>
          <Field label="Buyer" required error={errors.buyer_id} asDiv
                 hint={buyerHint && <BuyerHint hint={buyerHint} buyerId={form.buyer_id} onUse={(id) => u("buyer_id", id)} />}>
            <Dropdown lookupKey="buyers" value={form.buyer_id} onChange={pick("buyer_id")} invalid={!!errors.buyer_id} allowAdd={false} placeholder="Select buyer" />
          </Field>
          <Field label="Bank" required error={errors.bank_id} asDiv>
            <Dropdown lookupKey="banks" value={form.bank_id} onChange={pick("bank_id")} invalid={!!errors.bank_id} allowAdd={false} placeholder="Select bank" />
          </Field>
          <Field label="Buyer's order no." optional>{input("buyer_order_no")}</Field>
          <Field label="Buyer's order date" optional>{input("buyer_order_date", { type: "date" })}</Field>
        </div>
      </Card>

      <Card icon={Plane} title="Shipping & terms" desc="Blank payment terms and agreement print the buyer's defaults.">
        <div className="fields">
          <Field label="Pre-carriage" asDiv>
            <Dropdown lookupKey="freight_carriers" value={form.pre_carriage_id} onChange={pick("pre_carriage_id", "pre_carriage_text")} placeholder="SEQUEL" />
          </Field>
          <Field label="Vessel / flight" asDiv>
            <Dropdown lookupKey="freight_modes" value={form.flight_mode_id} onChange={pick("flight_mode_id", "flight_mode_text")} placeholder="BY AIR FREIGHT" />
          </Field>
          <Field label="Port of loading" asDiv>
            <Dropdown lookupKey="ports" value={form.port_of_loading_id} onChange={pick("port_of_loading_id", "port_of_loading_text")} placeholder="MUMBAI / INDIA" />
          </Field>
          <Field label="Payment terms" asDiv>
            <Dropdown lookupKey="payment_terms" value={form.terms_id} onChange={pick("terms_id", "terms_text")} placeholder="Buyer default" />
          </Field>
          <Field label="Preferential agreement" asDiv>
            <Dropdown lookupKey="preferential_agreements" value={form.preferential_agreement_id} onChange={pick("preferential_agreement_id", "preferential_agreement_text")} placeholder="Buyer default" />
          </Field>
        </div>
      </Card>

      <Card icon={Coins} title="Gold" desc="From the Diamond India purchase invoice.">
        <div className="fields">
          <Field label="Gold rate" required error={errors.gold_rate_usd_per_troy_oz} hint="USD per troy ounce">
            {input("gold_rate_usd_per_troy_oz", { placeholder: "4339.8413", pre: "$", suf: "/ oz", mode: "decimal" })}
          </Field>
          <Field label="Purity" required error={errors.gold_purity}>{input("gold_purity", { mode: "decimal" })}</Field>
          <Field label="Base-lock rate" hint={form.base_gold_rate_usd_per_gm.trim() ? "Typed under Advanced" : `Gold rate × ${lockRatio}`}>
            <div className="computed">
              {form.base_gold_rate_usd_per_gm.trim() || (autoBaseRate ? autoBaseRate.toString() : "—")}
              <span className="faint" style={{ fontWeight: 500 }}>USD / g pure</span>
            </div>
          </Field>
          <Field label="Purchase invoice no." required error={errors.gold_purchase_invoice_no}>
            {input("gold_purchase_invoice_no", { placeholder: "OX26100MUM1059" })}
          </Field>
          <Field label="Purchase date">{input("gold_purchase_date", { type: "date" })}</Field>
          <Field label="Supplier">{input("gold_purchase_party")}</Field>
          <Field label="Opening stock of this purchase" optional error={errors.gold_opening_stock_gm}
                 hint="Only the first time a purchase is used. Later invoices read it from the ledger.">
            {input("gold_opening_stock_gm", { placeholder: "e.g. 200", suf: "g", mode: "decimal" })}
          </Field>
        </div>
      </Card>

      <Card icon={Repeat} title="Exchange rates">
        <div className="fields">
          <Field label="Invoice rate" required error={errors.inr_usd_rate} hint="INR per USD for the invoice total">
            {input("inr_usd_rate", { placeholder: "95.35", pre: "₹", mode: "decimal" })}
          </Field>
          <Field label="Labour rate" optional error={errors.labour_inr_usd_rate}
                 hint="Converts labour ₹ to USD on the customs packing list. Blank = same as the invoice rate.">
            {input("labour_inr_usd_rate", { placeholder: form.inr_usd_rate || "same as invoice", pre: "₹", mode: "decimal" })}
          </Field>
        </div>
      </Card>

      <LotsCard lots={props.lots} form={form} setForm={setForm} hsnTable={props.hsnTable} defaultWastagePct={defaultWastagePct} />

      <Card icon={Package} title="Package & charges">
        <div className="fields">
          <Field label="Package gross weight" required error={errors.package_gross_wt_kg}>
            {input("package_gross_wt_kg", { suf: "kg", mode: "decimal" })}
          </Field>
          <Field label="Container no.">{input("container_number", { mode: "numeric" })}</Field>
          <Field label="Freight" error={errors.freight_usd}>{input("freight_usd", { pre: "$", mode: "decimal" })}</Field>
          <Field label="Insurance" error={errors.insurance_usd}>{input("insurance_usd", { pre: "$", mode: "decimal" })}</Field>
          <Field label="Discount" error={errors.discount_usd}>{input("discount_usd", { pre: "$", mode: "decimal" })}</Field>
          <Field label="Commission" error={errors.commission_usd}>{input("commission_usd", { pre: "$", mode: "decimal" })}</Field>
        </div>
      </Card>

      <section className="card">
        <details className="more" open={advancedOpen || undefined} style={{ borderTop: 0 }}>
          <summary>
            <ChevronRight size={16} className="chev" /><SlidersHorizontal size={15} /> Advanced
            <span className="summary-meta">Rounding and base-lock rate</span>
          </summary>
          <div className="more-body">
            <div className="fields two">
              <Field label="Base-lock rate override" optional error={errors.base_gold_rate_usd_per_gm}
                     hint={<>Blank = gold rate × {lockRatio}{autoBaseRate ? ` = ${autoBaseRate.toString()}` : ""}.</>}>
                {input("base_gold_rate_usd_per_gm", { placeholder: autoBaseRate ? `auto ${autoBaseRate.toString()}` : "auto from gold rate", suf: "USD/g", mode: "decimal" })}
              </Field>
              <Check checked={form.round_gross_2dp} onChange={(v) => u("round_gross_2dp", v)}
                     title="Round gross weight to 2 decimals" hint="Matches recent invoices (5.808 → 5.81). Untick to keep the sheet's 3 decimals." />
              <Check checked={form.round_base_lock_2dp} onChange={(v) => u("round_base_lock_2dp", v)}
                     title="Round base lock (AR) to 2 decimals" hint="Matches recent invoices. Changes the MFG cost by at most a cent." />
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}

function Check({ checked, onChange, title, hint }: { checked: boolean; onChange: (v: boolean) => void; title: ReactNode; hint?: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="check-title">{title}</span>
        {hint && <span className="check-hint" style={{ display: "block" }}>{hint}</span>}
      </span>
    </label>
  );
}
