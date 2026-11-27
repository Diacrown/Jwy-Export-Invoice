# Invoice Feed — Apps Script for the Main File

Collects one shipment's pieces from the Main File's **Main WS** tab into a clean
**Invoice Feed** tab, which the export-invoice app reads on its Upload step.
Main WS itself is never changed.

## Install (once, by someone with edit access to the Main File)

1. Open the Main File in Google Sheets → **Extensions → Apps Script**.
2. In `Code.gs`, select everything (Ctrl+A) and paste the whole of
   [`InvoiceFeed.gs`](InvoiceFeed.gs) over it. That one file is all it needs —
   the sidebar's HTML is at the bottom of it. (An older install also had an
   HTML file called `Sidebar`; it can be deleted.)
3. **Save** (Ctrl+S), close the editor and reload the sheet. A **DIACROWN** menu appears.
4. The first run asks for permission to read and edit this spreadsheet. The
   script touches only this file, and it writes only the Invoice Feed tab.

To update the script, paste the new `InvoiceFeed.gs` over `Code.gs` again.

## Use (each shipment)

1. **DIACROWN → Invoice feed…** opens the sidebar.
2. Pick the pieces one of three ways:
   - **Job numbers**: paste the **Cust PO** column of Swan's packing list
     ("6930-PD" finds job 6930; a style no. works too). The feed keeps your order.
   - **Selected rows**: select the rows on Main WS (rows hidden by a filter are skipped).
   - **Filter**: vendor (default Swan), status (default QC Pass), ship to, ship date.
3. **Build Invoice Feed**. Rows the clerk should look at are shaded amber, and
   the **Check** column says why: two certificates, no KT, a mistyped cert, etc.
4. Optional: type **Gross Wt / Net Wt** in the blue columns if there's no packing list.
   Rebuilding the tab clears anything typed in it.
5. **Download .csv for the app** (or File → Download → Comma-separated values
   with the Invoice Feed tab open), then drop the file in the app's **Main File** box.

In the app:
- **With Swan's packing list**, the feed fills certificates, centre-stone
  grades and the buyer. Feed pieces that aren't on the packing list are added
  unticked.
- **Without a packing list**, every feed row becomes a piece. The clerk types
  the gross weight (Main WS has none) and the USD/ct rates.

## What goes in the feed

| Column | From Main WS | Cleaned to |
|---|---|---|
| Job No, Style No | JobNo, ItemNo (or Style code) | as typed (`7763-04` stays text) |
| Customer, Ship To, Region | Customer, ShipTo, Loc | as typed |
| Item, Size, Qty | ItemType (or the item in Remarks), ItemSize, Qty | `RING`, `PENDANT`, `EARRING`… |
| KT, Colour | MetalType / MetalColor, else Metal KT/COL, else the `18KTYG` in Remarks | `18K`, `9K`, `18K-PD` · `Y`, `W`, `R`, `Y-W` |
| Stone Type | Mined or Lab (else StoneType) | `LGD`, `LGD Semi`, `Mined`, `Mount`, `Color Semi`… |
| Centre Stones, Side Stones | Center / Side Diam Details | pcs/carat pairs only (`1/4.56`, `4/0.26 4/0.47`) |
| Centre Shape, Centre Grade | Shape Col/Clarity | `Marquise`, `D-VS1` |
| Centre Cert, All Certs | Cert No. ×3 and Remarks | `IGI-LG826691229`; Centre Cert only when there's exactly one |
| Gross Wt, Net Wt | Nt Wt (practically always empty) | for the clerk |
| Stone Details, Stone Source, Status, Vendor, QC Pass Date, Ship Date, Remarks | same | as typed |
| Main WS Row, Check | — | row number for "see row 812"; what to look at |

The app finds the feed by its headings. Add new columns at the end and don't
rename any. The pure half of `InvoiceFeed.gs` is tested in
`tests/invoice-feed-gs.test.ts` and `tests/mainfeed.test.ts`; certificate and
grade cleaning must stay identical to `src/lib/mainws.ts`.
