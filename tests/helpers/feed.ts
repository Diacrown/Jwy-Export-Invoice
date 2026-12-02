/** Test helpers for the Main File's Invoice Feed: load apps-script/InvoiceFeed.gs
 *  into a sandbox (its pure half needs no Google services) and build a made-up
 *  Main WS grid with the real tab's 60 column headings. No business data. */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { REPO } from "./reference";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type FeedScript = Record<string, any>;

/** The source of apps-script/InvoiceFeed.gs. */
export const feedCode = (): string => fs.readFileSync(path.join(REPO, "apps-script", "InvoiceFeed.gs"), "utf8");

/** Runs script files the way Apps Script does — one after another, in ONE shared
 *  global scope — and returns that scope. `globals` stands in for Google services. */
export function runProject(files: string[], globals: Record<string, unknown> = {}): FeedScript {
  const ctx: FeedScript = { ...globals };
  vm.createContext(ctx);
  files.forEach((code, i) => vm.runInContext(code, ctx, { filename: `file${i + 1}.gs` }));
  return ctx;
}

/** Everything inside the script's DCInvoiceFeed namespace, callable from the test. */
export function loadFeedScript(): FeedScript {
  return runProject([feedCode()]).DCInvoiceFeed;
}

/** A stand-in for SpreadsheetApp.getUi() that records the menus built. */
export function fakeMenus() {
  const menus: { name: string; items: [string, string][] }[] = [];
  const SpreadsheetApp = {
    getUi: () => ({
      createMenu(name: string) {
        const menu = { name, items: [] as [string, string][] };
        const builder = {
          addItem(caption: string, fn: string) { menu.items.push([caption, fn]); return builder; },
          addToUi() { menus.push(menu); },
        };
        return builder;
      },
    }),
  };
  return { menus, SpreadsheetApp };
}

/** Main WS headings, A → BH, as the tab has them (one name replaced). */
export const MAIN_WS_HEADERS = [
  "Customer", "Loc", "ShipTo", "JobNo", "ItemNo", "Status", "CAD Issued To", "Inquiry start date", "CAD Issued Date",
  "Quotation Date", "SSP", "Approval Date", "Office Ship Date", "PODate", "DueDate", "Vendor", "VendorItemNo", "Approver",
  "Delay", "Stone Issue Date", "Office Ship Date", "QC pass Date", "Ship Date", "ItemType", "ItemSize", "Qty", "MetalType",
  "MetalColor", "AlloyType", "Rhodium", "StoneType", "StoneDetails", "StoneSource", "SettingType", "StampLogo", "StampMetal",
  "StampOther", "StampLoc", "Finding1", "Finding2", "Remarks", "Image1", "Image2", "Image3", "", "Customer Name", "Loc",
  "Po No.", "Item Size", "Center Diam Details", "Side Diam Details", "Mined or Lab", "Shape Col/Clarity", "Style code",
  "Metal KT/COL", "Nt Wt", "Cert No.", "Cert No.", "Cert No.", "Remarks",
];

export interface WsRow {
  customer?: string; loc?: string; shipTo?: string; job: string; item: string; status?: string; vendor?: string;
  qc?: string; ship?: string; itemType?: string; size?: string; qty?: string; metal?: string; colour?: string; alloy?: string;
  stoneType?: string; details?: string; source?: string; prodRemarks?: string; centre?: string; side?: string; mol?: string;
  shapeGrade?: string; style?: string; ktCol?: string; netWt?: string; certs?: string[]; remarks?: string;
}

/** One Main WS row (60 cells) from the fields a test cares about. */
export function wsRow(r: WsRow): string[] {
  const c: string[] = MAIN_WS_HEADERS.map(() => "");
  const at = (letter: string, v: string | undefined) => {
    let n = 0;
    for (const ch of letter) n = n * 26 + (ch.charCodeAt(0) - 64);
    c[n - 1] = v ?? "";
  };
  at("A", r.customer ?? "Test Customer"); at("B", r.loc ?? "B"); at("C", r.shipTo ?? "WS-BNE"); at("D", r.job); at("E", r.item);
  at("F", r.status ?? "QC Pass"); at("P", r.vendor ?? "Swan"); at("V", r.qc ?? ""); at("W", r.ship ?? "");
  at("X", r.itemType ?? "Ring"); at("Y", r.size ?? "M(UK)"); at("Z", r.qty ?? "1"); at("AA", r.metal ?? "18KT");
  at("AB", r.colour ?? "YG"); at("AC", r.alloy ?? "Standard"); at("AE", r.stoneType ?? "LGD"); at("AF", r.details ?? "");
  at("AG", r.source ?? "Diacrown"); at("AO", r.prodRemarks ?? ""); at("AT", r.customer ?? "Test Customer"); at("AU", r.loc ?? "B");
  at("AV", r.job); at("AX", r.centre ?? ""); at("AY", r.side ?? ""); at("AZ", r.mol ?? r.stoneType ?? "LGD");
  at("BA", r.shapeGrade ?? ""); at("BB", r.style ?? r.item); at("BC", r.ktCol ?? ""); at("BD", r.netWt ?? "");
  const certs = r.certs ?? [];
  at("BE", certs[0]); at("BF", certs[1]); at("BG", certs[2]); at("BH", r.remarks ?? "");
  return c;
}

export const grid = (rows: WsRow[]): string[][] => [MAIN_WS_HEADERS, ...rows.map(wsRow)];
