/**
 * DIACROWN — Invoice Feed for the export-invoice app.
 *
 * INSTALL AS ITS OWN FILE — never paste it over Code.gs or any other file,
 * those hold the sheet's own scripts. In the Main File: Extensions → Apps Script
 * → "+" beside Files → Script → name it InvoiceFeed → paste this whole file
 * into it → Save → reload the sheet. A separate "🧾 Invoice Feed" menu appears
 * next to the sheet's own menus (e.g. "📦 PO Actions") → "Open sidebar".
 * Full steps in apps-script/README.md.
 *
 * Safe next to the sheet's other scripts. All files of an Apps Script project
 * share one set of global names, so a second onOpen or a second SOURCE_SHEET
 * would replace (or break) the other file's. This file therefore:
 *   - keeps everything inside DCInvoiceFeed and adds only global names that
 *     start with dcInvoiceFeed / DCInvoiceFeed;
 *   - never replaces the sheet's own onOpen: it runs that one first, exactly as
 *     before, and adds its menu after it (see "the menu" at the end);
 *   - calls no Google service while it loads (it only defines things), so it
 *     cannot slow down or stop the other scripts.
 *
 * What it does: reads the Main WS tab, picks the pieces of ONE shipment (job
 * numbers pasted from Swan's packing list, the rows you selected, or a filter),
 * and writes them to an "Invoice Feed" tab — one row per piece, only the columns
 * the invoice needs, already cleaned the way the manual workbook prints them
 * (certificate IGI-LG830606356, grade D-VS1, KT 18K, colour Y-W). Download that
 * tab as .csv and drop it on the app's Upload step.
 *
 * It never edits Main WS. It only (re)writes the Invoice Feed tab.
 *
 * The part above "Apps Script glue" is plain JavaScript with no Google
 * services, so the repo's tests (tests/invoice-feed-gs.test.ts) run it.
 */

var DCInvoiceFeed = (function () {
// Everything down to "})();" near the end lives inside this function, so none of
// these names is visible to the sheet's other scripts.

var SOURCE_SHEET = 'Main WS';
var FEED_SHEET = 'Invoice Feed';

/** The app (src/parsers/mainws.ts) finds the feed by these headings. Add new
 *  columns at the end; renaming one breaks older app versions. */
var FEED_HEADERS = [
  'Job No', 'Style No', 'Customer', 'Ship To', 'Region', 'Item', 'Size', 'Qty', 'KT', 'Colour',
  'Stone Type', 'Centre Stones', 'Centre Shape', 'Centre Grade', 'Centre Cert', 'Side Stones', 'All Certs',
  'Gross Wt', 'Net Wt', 'Stone Details', 'Stone Source', 'Status', 'Vendor', 'QC Pass Date', 'Ship Date',
  'Remarks', 'Main WS Row', 'Check',
];

/** Main WS headings (lower-case, spaces collapsed, trailing "." dropped).
 *  The first heading found wins — Main WS repeats Customer, Loc and Remarks. */
var SOURCE_COLUMNS = {
  customer: ['customer', 'customer name'],
  loc: ['loc', 'location'],
  shipTo: ['shipto', 'ship to'],
  job: ['jobno', 'job no'],
  item: ['itemno', 'item no'],
  status: ['status'],
  vendor: ['vendor'],
  qcDate: ['qc pass date'],
  shipDate: ['ship date'],
  itemType: ['itemtype', 'item type'],
  itemSize: ['itemsize'],
  qty: ['qty'],
  metalType: ['metaltype', 'metal type'],
  metalColor: ['metalcolor', 'metal color', 'metal colour'],
  alloyType: ['alloytype', 'alloy type'],
  stoneType: ['stonetype', 'stone type'],
  stoneDetails: ['stonedetails', 'stone details'],
  stoneSource: ['stonesource', 'stone source'],
  centre: ['center diam details', 'centre diam details', 'center dia details'],
  side: ['side diam details', 'side dia details'],
  minedOrLab: ['mined or lab'],
  shapeGrade: ['shape col/clarity', 'shape col / clarity'],
  styleCode: ['style code'],
  metalKtCol: ['metal kt/col'],
  netWt: ['nt wt', 'net wt'],
};

// ── text helpers (kept in step with src/lib/mainws.ts) ──────────────────────

function normHeader_(s) {
  return String(s == null ? '' : s).replace(/^﻿/, '').toLowerCase().replace(/\s+/g, ' ').replace(/[.:]+$/, '').trim();
}

function key_(s) {
  return String(s == null ? '' : s).trim().toUpperCase().replace(/\s+/g, '');
}

var LABS_ = ['IGI', 'GIA', 'HRD', 'GCAL', 'IGL', 'SGL', 'GSI'];
var LAB_TOKEN_ = new RegExp('^(' + LABS_.join('|') + ')[:#.]?$');
var CERT_TOKEN_ = new RegExp('^(?:(' + LABS_.join('|') + ')[-:#]?)?(LG)?[-:#]?(\\d{7,12})$');

/** "LGD", "LGD Semi" → lab-grown; "Color+Mined", "Mined" → not. */
function isLabGrown_(text) {
  var t = String(text || '');
  return /\b(LGD|LAB)\b/i.test(t) && !/\bMINED\b/i.test(t);
}

/** Certificate numbers in free text, printed like EXP615: "IGI 828629159" on a
 *  lab-grown piece → "IGI-LG828629159", "LG731518108" → "IGI-LG731518108",
 *  "GIA 2141438171" → "GIA-2141438171". A bare number counts only inside a
 *  Cert No. column; "IGI 7+94661734" (a typo) is skipped. */
function extractCertificates_(text, certColumn, labGrown) {
  var out = [];
  var tokens = String(text || '').toUpperCase().split(/[\s,;/()]+/).filter(function (t) { return t; });
  tokens.forEach(function (tok, i) {
    var m = CERT_TOKEN_.exec(tok.replace(/[.:]$/, ''));
    if (!m) return;
    var prev = i > 0 ? LAB_TOKEN_.exec(tokens[i - 1]) : null;
    var lab = m[1] || (prev && prev[1]) || null;
    var lg = !!m[2];
    if (!lab && !lg && !certColumn) return;
    var digits = m[3];
    var cert;
    if (lg || (lab === 'IGI' && labGrown) || (!lab && labGrown)) cert = (lab || 'IGI') + '-LG' + digits;
    else if (lab) cert = lab + '-' + digits;
    else cert = digits;
    out.push(cert);
  });
  return out;
}

/** Distinct certificates of a row — Cert No. columns first, then Remarks. */
function rowCertificates_(certCells, remarkCells, labGrown) {
  var seen = {};
  var out = [];
  function add(c) {
    var d = c.replace(/\D/g, '');
    if (!seen[d]) { seen[d] = true; out.push(c); }
  }
  certCells.forEach(function (t) { extractCertificates_(t, true, labGrown).forEach(add); });
  remarkCells.forEach(function (t) { extractCertificates_(t, false, labGrown).forEach(add); });
  return out;
}

var CLARITY_ = 'FL|IF|VVS1|VVS2|VVS|VS1|VS2|VS|SI1|SI2|SI3|SI|I1|I2|I3';
var GRADE_RE_ = new RegExp('(?:^|\\s)([D-N](?:\\s*[-&]?\\s*[D-N])?)\\s*[/\\s-]\\s*(' + CLARITY_ + ')\\b', 'i');

/** "Long Radiant D/VS1" → { shape: "Long Radiant", grade: "D-VS1" }. */
function parseShapeGrade_(text) {
  var t = String(text || '').trim();
  var m = GRADE_RE_.exec(t);
  if (!m) return { shape: '', grade: '' };
  var colour = m[1].toUpperCase().replace(/[\s&-]/g, '');
  return { shape: t.slice(0, m.index).trim(), grade: colour + '-' + m[2].toUpperCase() };
}

/** "1/2.03 1/2.06" → "1/2.03 1/2.06" (only the pcs/carat pairs, as typed). */
function stonePairs_(text) {
  var out = [];
  var re = /(\d+)\s*\/\s*(\d*\.\d+|\d+)/g;
  var m;
  while ((m = re.exec(String(text || '')))) out.push(m[1] + '/' + m[2]);
  return out.join(' ');
}

/** "18KT", "09KT", "18KTYG" → "18K"; palladium alloy → "18K-PD". */
function kt_(metalType, ktCol, alloyType) {
  var cands = [metalType, ktCol];
  for (var i = 0; i < cands.length; i++) {
    var m = /^\s*0?(9|10|14|18|22)\s*K(?:T|ARAT)?/i.exec(String(cands[i] || ''));
    if (m) return m[1] + 'K' + (/pallad|\bPD\b/i.test(String(alloyType || '')) && m[1] === '18' ? '-PD' : '');
  }
  return '';
}

/** "YG" → "Y", "WG" → "W", "RG"/"PG" → "R", "YW" → "Y-W", "18KTYG" → "Y". */
function colour_(metalColor, ktCol) {
  var s = String(metalColor || '').toUpperCase();
  if (!s.trim()) s = String(ktCol || '').toUpperCase().replace(/^\s*\d+\s*K(T|ARAT)?/, '');
  s = s.replace(/YELLOW/g, 'Y').replace(/WHITE/g, 'W').replace(/ROSE|PINK/g, 'R').replace(/GOLD/g, '');
  var letters = s.replace(/P/g, 'R').replace(/[^YWR]/g, '');
  return ['Y', 'W', 'R'].filter(function (c) { return letters.indexOf(c) >= 0; }).join('-');
}

var ITEMS_ = [
  [/EAR|STUD|HOOP|HUGGIE|DROP/, 'EARRING'], [/PENDANT|PNDT/, 'PENDANT'], [/NECKLACE|NECKLET/, 'NECKLACE'],
  [/BANGLE/, 'BANGLE'], [/BRACELET|BRCLT/, 'BRACELET'], [/CHAIN/, 'CHAIN'], [/RING|BAND/, 'RING'],
];

/** Main WS ItemType → the word the invoice prints. */
function item_(itemType) {
  var t = String(itemType || '').trim().toUpperCase();
  for (var i = 0; i < ITEMS_.length; i++) if (ITEMS_[i][0].test(t)) return ITEMS_[i][1];
  return t;
}

/** Product category: "Mined or Lab" when it holds one, else StoneType. */
function stoneType_(minedOrLab, stoneType) {
  var looks = /LGD|LAB|MINED|NATURAL|MOUNT|COLOU?R|GEM|SEMI|PRECIOUS|PLAIN|DIAMOND/i;
  if (looks.test(String(minedOrLab || ''))) return String(minedOrLab).trim();
  return String(stoneType || '').trim();
}

/** Last d-m-y date in a hand-typed cell ("5-5-26 7-5-26 8-5-2026", "4.6-26") as "2026-05-08". */
function lastDate_(text) {
  var re = /(\d{1,2})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{2,4})/g;
  var m;
  var last = '';
  while ((m = re.exec(String(text || '')))) {
    var y = m[3].length === 2 ? '20' + m[3] : m[3];
    var mo = ('0' + m[2]).slice(-2);
    var d = ('0' + m[1]).slice(-2);
    if (Number(mo) >= 1 && Number(mo) <= 12 && Number(d) >= 1 && Number(d) <= 31) last = y + '-' + mo + '-' + d;
  }
  return last;
}

// ── building the feed ───────────────────────────────────────────────────────

/** Index of the heading row (first 15 rows) and a column lookup. */
function sourceColumns_(grid) {
  for (var r = 0; r < Math.min(grid.length, 15); r++) {
    var head = grid[r].map(normHeader_);
    if (head.indexOf('jobno') < 0 || head.indexOf('itemno') < 0) continue;
    var col = {};
    Object.keys(SOURCE_COLUMNS).forEach(function (k) {
      col[k] = -1;
      var names = SOURCE_COLUMNS[k];
      for (var i = 0; i < names.length && col[k] < 0; i++) col[k] = head.indexOf(names[i]);
    });
    col.certs = [];
    col.remarks = [];
    head.forEach(function (h, i) {
      if (h === 'cert no') col.certs.push(i);
      if (h === 'remarks') col.remarks.push(i);
    });
    return { headerRow: r, col: col };
  }
  throw new Error('No JobNo / ItemNo headings in the first 15 rows of ' + SOURCE_SHEET + '.');
}

/** One Main WS row → one feed row (in FEED_HEADERS order). */
function feedRow_(cells, rowNo, col) {
  function get(i) { return i >= 0 ? String(cells[i] == null ? '' : cells[i]).trim() : ''; }
  var check = [];
  var category = stoneType_(get(col.minedOrLab), get(col.stoneType));
  var lab = isLabGrown_(category);
  var sg = parseShapeGrade_(get(col.shapeGrade));
  var certCells = col.certs.map(get).filter(function (x) { return x; });
  var remarkCells = col.remarks.map(get).filter(function (x) { return x; });
  var certs = rowCertificates_(certCells, remarkCells, lab);
  var centre = stonePairs_(get(col.centre));
  var side = stonePairs_(get(col.side));
  var remarks = remarkCells.length ? remarkCells[remarkCells.length - 1] : '';
  // MetalType / MetalColor first, then Metal KT/COL, then the "18KTWG" in Remarks.
  var metalInRemarks = (/\b0?(?:9|10|14|18|22)\s*KT\s*[A-Z]{0,3}\b/i.exec(remarks) || [''])[0];
  var kt = kt_(get(col.metalType), get(col.metalKtCol) || metalInRemarks, get(col.alloyType));
  var colour = colour_(get(col.metalColor), get(col.metalKtCol) || metalInRemarks);
  var itemInRemarks = (/\b(RINGS?|BANDS?|PENDANTS?|EARRINGS?|STUDS?|BRACELETS?|NECKLACES?|BANGLES?|CHAINS?)\b/i.exec(remarks) || ['', ''])[1];
  var itemType = get(col.itemType) || itemInRemarks;

  if (!kt) check.push('No gold KT in Main WS (MetalType "' + get(col.metalType) + '")');
  if (!colour) check.push('No metal colour in Main WS');
  if (certs.length > 1) check.push(certs.length + ' certificates — keep the one for the centre stone in Centre Cert');
  var centreOne = /^1\//.test(centre) && centre.indexOf(' ') < 0;
  if (centreOne && /LGD|LAB|MINED|NATURAL/i.test(category) && !certs.length) check.push('Centre stone has no certificate in Main WS');
  if (centreOne && /LGD|LAB|MINED|NATURAL/i.test(category) && !sg.grade) check.push('Centre stone has no colour/clarity in Main WS');
  if (centre.indexOf(' ') >= 0) check.push('Two centre stones listed (' + centre + ') — keep the one in this piece');
  if (!certs.length && remarkCells.some(function (t) { return new RegExp('\\b(' + LABS_.join('|') + ')\\b', 'i').test(t); })) {
    check.push('Remarks mention a lab but the certificate number could not be read');
  }

  return [
    get(col.job), get(col.item) || get(col.styleCode), get(col.customer), get(col.shipTo), get(col.loc),
    item_(itemType), get(col.itemSize), get(col.qty) || '1', kt, colour,
    category, centre, sg.shape, sg.grade, certs.length === 1 ? certs[0] : '', side, certs.join(', '),
    '', get(col.netWt), get(col.stoneDetails), get(col.stoneSource), get(col.status), get(col.vendor),
    get(col.qcDate), get(col.shipDate), remarks, String(rowNo), check.join('; '),
  ];
}

/** "6713\n6900-PD, R0221-0200" → tokens. */
function splitTokens_(text) {
  return String(text || '').split(/[\s,;]+/).map(function (t) { return t.trim(); }).filter(function (t) { return t; });
}

/**
 * Pick the rows of one shipment and turn them into feed rows.
 *
 * opts.mode:
 *   'jobs'      opts.jobs = text of job numbers (or style numbers), any separator.
 *               "6930-PD" also finds job 6930. Output follows the order typed.
 *   'selection' opts.rows = 1-based sheet row numbers.
 *   'filter'    opts.vendor / opts.status / opts.shipTo (exact, case-insensitive;
 *               blank = any) and opts.shipDate "yyyy-mm-dd" (blank = any).
 *
 * Returns { rows, notFound, duplicates, checks, matched }.
 */
function buildFeedRows_(grid, opts) {
  var sc = sourceColumns_(grid);
  var col = sc.col;
  var first = sc.headerRow + 1;
  function cell(r, i) { return i >= 0 ? key_(grid[r][i]) : ''; }

  var picked = [];      // grid indexes, in output order
  var notFound = [];
  var duplicates = [];
  var mode = opts && opts.mode;

  if (mode === 'jobs') {
    var byJob = {};
    var byStyle = {};
    for (var r = first; r < grid.length; r++) {
      var j = cell(r, col.job);
      if (j) (byJob[j] = byJob[j] || []).push(r);
      [cell(r, col.item), cell(r, col.styleCode)].forEach(function (s, n, arr) {
        if (s && (n === 0 || s !== arr[0])) (byStyle[s] = byStyle[s] || []).push(r);
      });
    }
    var used = {};
    splitTokens_(opts.jobs).forEach(function (tok) {
      var k = key_(tok);
      var hits = byJob[k] || (byJob[k.replace(/-?PD$/, '')]) || byStyle[k] || [];
      if (!hits.length) { notFound.push(tok); return; }
      if (hits.length > 1) duplicates.push(tok + ' (rows ' + hits.map(function (x) { return x + 1; }).join(', ') + ')');
      hits.forEach(function (h) { if (!used[h]) { used[h] = true; picked.push(h); } });
    });
  } else if (mode === 'selection') {
    var seen = {};
    (opts.rows || []).slice().sort(function (a, b) { return a - b; }).forEach(function (n) {
      var r = n - 1;
      if (r >= first && r < grid.length && !seen[r] && (cell(r, col.job) || cell(r, col.item))) { seen[r] = true; picked.push(r); }
    });
  } else if (mode === 'filter') {
    var vendor = key_(opts.vendor);
    var status = key_(opts.status);
    var shipTo = key_(opts.shipTo);
    var date = String(opts.shipDate || '').trim();
    for (var r2 = first; r2 < grid.length; r2++) {
      if (!cell(r2, col.job) && !cell(r2, col.item)) continue;
      if (vendor && cell(r2, col.vendor) !== vendor) continue;
      if (status && cell(r2, col.status) !== status) continue;
      if (shipTo && cell(r2, col.shipTo) !== shipTo) continue;
      if (date && lastDate_(grid[r2][col.shipDate]) !== date) continue;
      picked.push(r2);
    }
  } else {
    throw new Error('Pick how to choose the pieces: job numbers, selected rows or a filter.');
  }

  var rows = picked.map(function (r) { return feedRow_(grid[r], r + 1, col); });
  var checks = rows.filter(function (row) { return row[row.length - 1]; }).length;
  return { rows: rows, notFound: notFound, duplicates: duplicates, checks: checks, matched: rows.length };
}

/** Distinct values (with counts) of a column, most common first — for the sidebar's dropdowns. */
function distinct_(grid, colIndex, first) {
  var counts = {};
  var label = {};
  for (var r = first; r < grid.length; r++) {
    var raw = String(grid[r][colIndex] == null ? '' : grid[r][colIndex]).trim();
    if (!raw) continue;
    var k = key_(raw);
    counts[k] = (counts[k] || 0) + 1;
    if (!label[k]) label[k] = raw;
  }
  return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || (a < b ? -1 : 1); })
    .map(function (k) { return { value: label[k], count: counts[k] }; });
}

/** RFC 4180 CSV — every value quoted when it has a comma, quote or line break. */
function toCsv_(values) {
  return values.map(function (row) {
    return row.map(function (v) {
      var s = String(v == null ? '' : v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',');
  }).join('\r\n') + '\r\n';
}

// ── Apps Script glue (needs SpreadsheetApp / HtmlService) ───────────────────

var menuAdded = false;

/** Adds the menu once per run, however many times it is asked to. */
function addMenu_() {
  if (menuAdded) return;
  menuAdded = true;
  SpreadsheetApp.getUi().createMenu('🧾 Invoice Feed')
    .addItem('Open sidebar', 'dcInvoiceFeedSidebar')
    .addToUi();
}

function showSidebar_() {
  var html = HtmlService.createHtmlOutput(SIDEBAR_HTML_).setTitle('Invoice feed');
  SpreadsheetApp.getUi().showSidebar(html);
}

function sourceGrid_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SOURCE_SHEET);
  if (!sh) throw new Error('This file has no "' + SOURCE_SHEET + '" tab.');
  // Display values: "7763-04", "1/2.50" and "29-10-26" stay exactly as typed.
  return sh.getDataRange().getDisplayValues();
}

/** Rows the user has selected on Main WS, skipping rows hidden by a filter. */
function selectedRows_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getActiveSheet();
  if (sh.getName() !== SOURCE_SHEET) throw new Error('Go to the ' + SOURCE_SHEET + ' tab and select the rows first.');
  var list = ss.getActiveRangeList();
  if (!list) return [];
  var last = sh.getLastRow();
  var spans = list.getRanges().map(function (rg) { return [Math.max(rg.getRow(), 2), Math.min(rg.getLastRow(), last)]; });
  var total = spans.reduce(function (a, s) { return a + Math.max(0, s[1] - s[0] + 1); }, 0);
  if (total > 1500) throw new Error(total + ' rows are selected — select only this shipment\'s rows (click the row numbers).');
  var rows = [];
  spans.forEach(function (s) {
    for (var r = s[0]; r <= s[1]; r++) {
      if (!sh.isRowHiddenByFilter(r) && !sh.isRowHiddenByUser(r)) rows.push(r);
    }
  });
  return rows;
}

/** Sidebar start-up: the values for the Filter dropdowns. */
function getFeedOptions() {
  var grid = sourceGrid_();
  var sc = sourceColumns_(grid);
  var first = sc.headerRow + 1;
  return {
    vendors: sc.col.vendor >= 0 ? distinct_(grid, sc.col.vendor, first) : [],
    statuses: sc.col.status >= 0 ? distinct_(grid, sc.col.status, first) : [],
    shipTos: sc.col.shipTo >= 0 ? distinct_(grid, sc.col.shipTo, first) : [],
  };
}

/** Sidebar "Selected rows" tab: how many rows are selected (without reading Main WS). */
function countSelectedRows() {
  return { selected: selectedRows_().length };
}

/** Build the Invoice Feed tab. Called from the sidebar. */
function buildFeed(opts) {
  var o = opts || {};
  if (o.mode === 'selection') o.rows = selectedRows_();
  var res = buildFeedRows_(sourceGrid_(), o);
  if (!res.rows.length) {
    return { matched: 0, notFound: res.notFound, duplicates: res.duplicates, checks: 0 };
  }
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(FEED_SHEET) || ss.insertSheet(FEED_SHEET);
  sh.clear();
  var values = [FEED_HEADERS].concat(res.rows);
  var range = sh.getRange(1, 1, values.length, FEED_HEADERS.length);
  range.setNumberFormat('@');          // plain text: "7763-04" must not become a date
  range.setValues(values);
  sh.getRange(1, 1, 1, FEED_HEADERS.length).setFontWeight('bold').setBackground('#0f2a44').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  var checkCol = FEED_HEADERS.length;
  res.rows.forEach(function (row, i) {
    if (row[checkCol - 1]) sh.getRange(i + 2, 1, 1, checkCol).setBackground('#fff4d6');
  });
  var gross = FEED_HEADERS.indexOf('Gross Wt') + 1;
  sh.getRange(2, gross, res.rows.length, 2).setBackground('#eef6ff');
  sh.autoResizeColumns(1, FEED_HEADERS.length);
  sh.getRange(1, 1).setNote('Built ' + new Date().toLocaleString() + ' from ' + SOURCE_SHEET + ' — '
    + describe_(o) + '. Rebuilding replaces this tab, including anything typed in it.');
  ss.setActiveSheet(sh);
  return { matched: res.matched, notFound: res.notFound, duplicates: res.duplicates, checks: res.checks };
}

function describe_(o) {
  if (o.mode === 'jobs') return splitTokens_(o.jobs).length + ' job numbers';
  if (o.mode === 'selection') return (o.rows || []).length + ' selected rows';
  return ['vendor ' + (o.vendor || 'any'), 'status ' + (o.status || 'any'), 'ship to ' + (o.shipTo || 'any'),
    'ship date ' + (o.shipDate || 'any')].join(', ');
}

/** The Invoice Feed tab as CSV (with anything typed into it since it was built). */
function getFeedCsv() {
  var sh = SpreadsheetApp.getActive().getSheetByName(FEED_SHEET);
  if (!sh) throw new Error('Build the Invoice Feed first.');
  var tz = Session.getScriptTimeZone();
  var name = 'Invoice Feed ' + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HHmm') + '.csv';
  return { name: name, csv: toCsv_(sh.getDataRange().getDisplayValues()) };
}

// ── the sidebar (kept in this file so installing is a single paste) ─────────

var SIDEBAR_HTML_ = `<!DOCTYPE html>
<html>
<head>
  <base target="_top">
  <meta charset="utf-8">
  <style>
    :root { --navy: #0f2a44; --gold: #b8954f; --ink: #1d2733; --muted: #5d6b7a; --line: #d9dee5; --bg: #f6f7f9;
            --ok: #1f7a4d; --warn: #8a5a00; --warn-bg: #fff4d6; --bad: #a12b2b; --bad-bg: #fdecec; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 14px; font: 13px/1.45 Roboto, Arial, sans-serif; color: var(--ink); background: #fff; }
    h1 { font-size: 15px; margin: 0 0 4px; color: var(--navy); }
    p { margin: 0 0 10px; color: var(--muted); }
    .tabs { display: flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; margin: 12px 0; }
    .tabs button { flex: 1; border: 0; background: var(--bg); padding: 8px 4px; font: inherit; font-size: 12px; cursor: pointer; color: var(--muted); }
    .tabs button + button { border-left: 1px solid var(--line); }
    .tabs button.on { background: var(--navy); color: #fff; font-weight: 600; }
    .pane { display: none; }
    .pane.on { display: block; }
    label { display: block; font-weight: 600; font-size: 12px; margin: 10px 0 4px; }
    textarea, select, input { width: 100%; font: inherit; padding: 7px 8px; border: 1px solid var(--line); border-radius: 6px; background: #fff; }
    textarea { min-height: 120px; resize: vertical; font-family: Consolas, monospace; font-size: 12px; }
    .hint { font-size: 11.5px; color: var(--muted); margin-top: 4px; }
    .btn { display: block; width: 100%; margin-top: 14px; padding: 9px; border-radius: 6px; border: 1px solid var(--navy);
           background: var(--navy); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .btn.secondary { background: #fff; color: var(--navy); }
    .btn:disabled { opacity: .55; cursor: default; }
    .msg { margin-top: 14px; padding: 10px; border-radius: 6px; background: var(--bg); border: 1px solid var(--line); }
    .msg.ok { border-color: #bfe3cf; background: #eef8f2; }
    .msg.warn { border-color: #f0d79a; background: var(--warn-bg); }
    .msg.bad { border-color: #f0b8b8; background: var(--bad-bg); color: var(--bad); }
    .msg strong { display: block; margin-bottom: 4px; color: var(--ink); }
    .msg ul { margin: 6px 0 0; padding-left: 18px; }
    .steps { margin: 14px 0 0; padding-left: 18px; color: var(--muted); font-size: 12px; }
    .steps li { margin-bottom: 3px; }
  </style>
</head>
<body>
  <h1>Invoice feed</h1>
  <p>Collects one shipment's pieces from <b>Main WS</b> into the <b>Invoice Feed</b> tab for the DIACROWN export-invoice app. Main WS is not changed.</p>

  <div class="tabs" role="tablist">
    <button class="on" data-mode="jobs" role="tab">Job numbers</button>
    <button data-mode="selection" role="tab">Selected rows</button>
    <button data-mode="filter" role="tab">Filter</button>
  </div>

  <div class="pane on" id="pane-jobs">
    <label for="jobs">Job numbers (or style numbers)</label>
    <textarea id="jobs" placeholder="6713&#10;6900&#10;6930-PD&#10;7763-04"></textarea>
    <div class="hint">Copy the <b>Cust PO</b> column of Swan's packing list and paste it here — one per line, or separated by commas. "6930-PD" finds job 6930.</div>
  </div>

  <div class="pane" id="pane-selection">
    <p style="margin-top:4px">On the <b>Main WS</b> tab, select the rows of this shipment (click the row numbers; hold Ctrl for more). Rows hidden by a filter are skipped.</p>
    <div class="msg" id="sel-count">Checking the selection…</div>
    <button class="btn secondary" id="recount" type="button">Count selected rows again</button>
  </div>

  <div class="pane" id="pane-filter">
    <label for="vendor">Vendor</label>
    <select id="vendor"><option value="">Any</option></select>
    <label for="status">Status</label>
    <select id="status"><option value="">Any</option></select>
    <label for="shipTo">Ship to</label>
    <select id="shipTo"><option value="">Any</option></select>
    <label for="shipDate">Ship date</label>
    <input id="shipDate" type="date">
    <div class="hint">Leave the date empty for pieces not shipped yet (Status "QC Pass"). A date matches the last date typed in Main WS's Ship Date cell.</div>
  </div>

  <button class="btn" id="build" type="button">Build Invoice Feed</button>
  <div id="result"></div>
  <button class="btn secondary" id="download" type="button" style="display:none">Download .csv for the app</button>

  <ol class="steps">
    <li>Check the amber rows in the Invoice Feed tab (a note says what to look at).</li>
    <li>Optional: type gross / net weights in the blue columns if you have no Swan packing list.</li>
    <li>Download the .csv and drop it in the app's <b>Main File</b> box, next to Swan's packing list.</li>
  </ol>
  <p class="hint" style="margin-top:8px">If the download doesn't start: open the Invoice Feed tab, then File → Download → Comma-separated values (.csv).</p>

  <script>
    var mode = 'jobs';
    var $ = function (id) { return document.getElementById(id); };

    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        mode = b.getAttribute('data-mode');
        document.querySelectorAll('.tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
        document.querySelectorAll('.pane').forEach(function (p) { p.classList.toggle('on', p.id === 'pane-' + mode); });
        if (mode === 'selection') recount();
      });
    });

    function fill(sel, items, preferred) {
      items.forEach(function (it) {
        var o = document.createElement('option');
        o.value = it.value;
        o.textContent = it.value + ' (' + it.count + ')';
        if (preferred && it.value.toLowerCase() === preferred.toLowerCase()) o.selected = true;
        sel.appendChild(o);
      });
    }

    function show(kind, html) { $('result').innerHTML = '<div class="msg ' + kind + '">' + html + '</div>'; }
    function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function list(items) { return '<ul>' + items.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'; }
    function fail(e) { busy(false); show('bad', '<strong>Something went wrong</strong>' + esc(e && e.message ? e.message : e)); }
    function busy(on) { $('build').disabled = on; $('build').textContent = on ? 'Reading Main WS…' : 'Build Invoice Feed'; }

    function recount() {
      $('sel-count').textContent = 'Checking the selection…';
      google.script.run.withSuccessHandler(function (o) {
        $('sel-count').textContent = o.selected ? o.selected + ' row' + (o.selected === 1 ? '' : 's') + ' selected on Main WS.' : 'Nothing selected on Main WS yet.';
      }).withFailureHandler(function (e) { $('sel-count').textContent = e && e.message ? e.message : String(e); }).dcInvoiceFeedCount();
    }
    $('recount').addEventListener('click', recount);

    google.script.run.withSuccessHandler(function (o) {
      fill($('vendor'), o.vendors, 'Swan');
      fill($('status'), o.statuses, 'QC Pass');
      fill($('shipTo'), o.shipTos, '');
    }).withFailureHandler(fail).dcInvoiceFeedOptions();

    $('build').addEventListener('click', function () {
      var opts = { mode: mode };
      if (mode === 'jobs') {
        opts.jobs = $('jobs').value;
        if (!opts.jobs.trim()) { show('warn', 'Paste at least one job number.'); return; }
      }
      if (mode === 'filter') {
        opts.vendor = $('vendor').value; opts.status = $('status').value;
        opts.shipTo = $('shipTo').value; opts.shipDate = $('shipDate').value;
      }
      busy(true);
      $('download').style.display = 'none';
      google.script.run.withSuccessHandler(function (r) {
        busy(false);
        if (!r.matched) {
          show('warn', '<strong>No pieces found</strong>' + (r.notFound.length ? 'Not in Main WS:' + list(r.notFound) : 'Nothing in Main WS matches this choice.'));
          return;
        }
        var html = '<strong>' + r.matched + ' piece' + (r.matched === 1 ? '' : 's') + ' written to the Invoice Feed tab</strong>';
        if (r.checks) html += r.checks + ' row' + (r.checks === 1 ? ' has' : 's have') + ' a note in the Check column (shaded amber).';
        if (r.notFound.length) html += '<br>Not in Main WS:' + list(r.notFound);
        if (r.duplicates.length) html += '<br>On more than one Main WS row — all were added, remove the extra:' + list(r.duplicates);
        show(r.notFound.length || r.duplicates.length || r.checks ? 'warn' : 'ok', html);
        $('download').style.display = 'block';
      }).withFailureHandler(fail).dcInvoiceFeedBuild(opts);
    });

    $('download').addEventListener('click', function () {
      $('download').disabled = true;
      google.script.run.withSuccessHandler(function (f) {
        $('download').disabled = false;
        var url = URL.createObjectURL(new Blob([f.csv], { type: 'text/csv;charset=utf-8' }));
        var a = document.createElement('a');
        a.href = url; a.download = f.name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      }).withFailureHandler(function (e) { $('download').disabled = false; fail(e); }).dcInvoiceFeedCsv();
    });
  </script>
</body>
</html>
`;

return {
  addMenu_: addMenu_,
  showSidebar_: showSidebar_,
  getFeedOptions: getFeedOptions,
  countSelectedRows: countSelectedRows,
  buildFeed: buildFeed,
  getFeedCsv: getFeedCsv,
  SOURCE_SHEET: SOURCE_SHEET,
  FEED_SHEET: FEED_SHEET,
  FEED_HEADERS: FEED_HEADERS,
  SOURCE_COLUMNS: SOURCE_COLUMNS,
  normHeader_: normHeader_,
  key_: key_,
  isLabGrown_: isLabGrown_,
  extractCertificates_: extractCertificates_,
  rowCertificates_: rowCertificates_,
  parseShapeGrade_: parseShapeGrade_,
  stonePairs_: stonePairs_,
  kt_: kt_,
  colour_: colour_,
  item_: item_,
  stoneType_: stoneType_,
  lastDate_: lastDate_,
  sourceColumns_: sourceColumns_,
  feedRow_: feedRow_,
  splitTokens_: splitTokens_,
  buildFeedRows_: buildFeedRows_,
  distinct_: distinct_,
  toCsv_: toCsv_,
  SIDEBAR_HTML_: SIDEBAR_HTML_,
};
})();

// ── the global names this file adds (and the onOpen wrapper at the end) ─────
// The menu item and the sidebar can only call global functions.

/** Adds the "🧾 Invoice Feed" menu (only once, even if called twice). */
function dcInvoiceFeedMenu() {
  try {
    DCInvoiceFeed.addMenu_();
  } catch (e) {
    console.warn('Invoice Feed menu not added: ' + e); // never stop the sheet's own onOpen
  }
}

/** Opens the sidebar. Also runnable from the editor (Run ▸ dcInvoiceFeedSidebar) without the menu. */
function dcInvoiceFeedSidebar() { DCInvoiceFeed.showSidebar_(); }
function dcInvoiceFeedOptions() { return DCInvoiceFeed.getFeedOptions(); }
function dcInvoiceFeedCount() { return DCInvoiceFeed.countSelectedRows(); }
function dcInvoiceFeedBuild(opts) { return DCInvoiceFeed.buildFeed(opts); }
function dcInvoiceFeedCsv() { return DCInvoiceFeed.getFeedCsv(); }

// ── the menu ────────────────────────────────────────────────────────────────
// A sheet runs only one onOpen, and the Main File's own one (in another file)
// builds its menus, e.g. "📦 PO Actions". This does NOT replace it: it keeps
// that onOpen, runs it first exactly as before, then adds the Invoice Feed menu.
// It needs this file BELOW the file with the sheet's onOpen in the editor's
// file list (a new file goes to the bottom). If the Invoice Feed menu ever
// doesn't show, add the line  dcInvoiceFeedMenu();  inside the sheet's own
// onOpen — the menu is still added only once.
(function (scope) {
  var sheetsOwn = scope.onOpen;
  if (typeof sheetsOwn === 'function' && sheetsOwn.dcInvoiceFeed) return; // already done
  var onOpenWithFeed = function () {
    try {
      if (typeof sheetsOwn === 'function') return sheetsOwn.apply(this, arguments);
    } finally {
      dcInvoiceFeedMenu();
    }
  };
  onOpenWithFeed.dcInvoiceFeed = true;
  scope.onOpen = onOpenWithFeed;
})(typeof globalThis !== 'undefined' ? globalThis : this);
