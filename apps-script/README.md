# Invoice Feed — Apps Script for the Main File

Collects one shipment's pieces from the Main File's **Main WS** tab into a clean
**Invoice Feed** tab, which the export-invoice app reads on its Upload step.
Main WS itself is never changed.

## Install (once, by someone with edit access to the Main File)

The Main File already has scripts of its own (they build the **📦 PO Actions**
menu). **Add this one as a separate file. Never paste it over `Code.gs` or any
other file.** You don't need to change any of the existing code.

1. Open the Main File in Google Sheets → **Extensions → Apps Script**.
2. **Remove any earlier copy of this script first.** Look in every file for a block
   that starts `DIACROWN — Invoice Feed for the export-invoice app` and ends
   with the sidebar's `</html>`. Delete that block (or the whole file, if that's
   all it holds). An HTML file called `Sidebar` from an older install can go too.
3. Click **+** next to *Files* → **Script**, name it `InvoiceFeed`, delete the
   empty `myFunction` it starts with, and paste the whole of
   [`InvoiceFeed.gs`](InvoiceFeed.gs) into it. Keep `InvoiceFeed` at the
   **bottom** of the file list (a new file goes there anyway).
4. **Save** (Ctrl+S), close the editor and reload the sheet. The menu bar shows
   **📦 PO Actions** as before and, next to it, a separate **🧾 Invoice Feed**
   menu.
5. The first time you open the sidebar, Google asks for permission to read and
   edit this spreadsheet. The script touches only this file, and writes only the
   Invoice Feed tab.

**No 🧾 Invoice Feed menu?** Find the file with `function onOpen` (the one that
builds 📦 PO Actions). Add this line just before that function's closing `}`, then save and reload:
```js
dcInvoiceFeedMenu();
```
The menu is still added only once. To open the sidebar without any menu: in
the editor, open `InvoiceFeed`, pick `dcInvoiceFeedSidebar` in the function list
at the top, and click **Run**.

**To update the script**, open the `InvoiceFeed` file, press Ctrl+A *inside that
file*, paste the new version over it and save.

### Why it can't break the other scripts

All files in an Apps Script project share one set of global names. If two files
both define `function onOpen`, only one is kept, and the other file's menus
disappear. That is what happened with the first version: 📦 PO Actions was
replaced by DIACROWN. If one file says `const SOURCE_SHEET` and another says
`var SOURCE_SHEET`, **every** script in the file stops with "Identifier has
already been declared". This script now:

- keeps everything inside one object, `DCInvoiceFeed`. The only other global names
  it adds are `dcInvoiceFeedMenu`, `dcInvoiceFeedSidebar`, `dcInvoiceFeedOptions`,
  `dcInvoiceFeedCount`, `dcInvoiceFeedBuild` and `dcInvoiceFeedCsv`;
- doesn't declare its own `onOpen`. At the bottom it takes the sheet's existing
  `onOpen` and runs it first, exactly as before (same event, same errors). Then
  it adds the 🧾 Invoice Feed menu, through `dcInvoiceFeedMenu()`, which never
  throws. This only works if the sheet's file loads first, which is why
  `InvoiceFeed` stays at the bottom of the list. If it loads first instead,
  the sheet's `onOpen` wins and nothing breaks; only the feed menu is missing;
- calls no Google service while it loads, so it adds nothing to the other
  scripts' runs.

`tests/invoice-feed-gs.test.ts` runs it next to a made-up "📦 PO Actions" file
that uses the same names, in both load orders.

## If the sheet's other scripts stopped working

The first version of this script (before 27 Nov 2026) broke other scripts in two
ways. It defined `onOpen`, `SOURCE_SHEET`, `FEED_HEADERS`, `buildFeed`, `key_`…
as globals. And its install note said to paste it **over** `Code.gs`. To repair:

1. **If the old code is still in its own file**, delete it. Your own menus
   (📦 PO Actions) come back as soon as you save and reload. Then follow Install
   steps 3–4.
2. **If it was pasted over `Code.gs` and `Code.gs` had the sheet's own code**,
   that code was replaced. Ways to get it back, quickest first:
   - **The editor tab is still open**: click inside `Code.gs` and press Ctrl+Z
     until the old code is back. Copy it somewhere safe *before* doing anything
     else. Undo history is lost when the tab is reloaded or closed.
   - **Project History**: the clock icon in the Apps Script editor's left bar.
     It lists *versions* saved through *Deploy*. Open the newest version from
     before the paste and copy `Code.gs` out of it. If the list is empty, there
     are no saved versions.
   - **An older copy of the Main File**: *File → Make a copy* also copies its
     scripts. Search Drive for "Copy of …" or a backup of the Main File, open it,
     go to *Extensions → Apps Script*, and copy `Code.gs` from there.
   - **Whoever wrote the scripts** may still have them.

   Then put the recovered code back into `Code.gs` and install this script as
   its own file (steps 3–4).

## Use (each shipment)

1. **🧾 Invoice Feed → Open sidebar**.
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
grade cleaning must stay identical to `src/lib/mainws.ts`. Keep every new
global name prefixed `dcInvoiceFeed`. Everything else goes inside `DCInvoiceFeed`.
