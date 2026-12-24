// Sheet DASHBOARD dan STATISTIC dalam Excel "All", ikut fail Summary Checklist asal.
// DASHBOARD: kad jumlah, 4 carta dan jadual bulanan. STATISTIC: satu carta setiap bulan, kiraan ikut orang.
// Jadualnya guna formula yang merujuk sheet bulanan, dengan nilai siap dikira supaya terus nampak.
const { breakdown, yearsOf } = require('./dashboard');
const { ALL_COLUMNS, monthName } = require('./records');
const { esc, col, XMLNS } = require('./xlsx');

// sama dengan warna carta dalam page Dashboard
const COLORS = ['257DE0', 'F47230', '00B894', 'F2A600', 'EE7FAC', '008A17', '6A4CE2'];
const OTHERS = '9AA3AF';
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// gaya dalam styles.xml (lib/xlsx.js)
const S = { head: 1, left: 2, center: 4, title: 5, big: 6, label: 7, percent: 8, note: 9, total: 10, section: 11, band: 12, month: 13 };
const HEADER_ROW = 46, FIRST = 47, LAST = 58, TOTAL_ROW = 59, SHARE_ROW = 60;

const DATE_COL = col(ALL_COLUMNS.findIndex((c) => c[0] === 'date'));
const CHECKER_COL = col(ALL_COLUMNS.findIndex((c) => c[0] === 'checker'));

// sel diletak mengikut (lajur, baris), kemudian ditulis jadi XML ikut susunan yang Excel mahu
function grid() {
  const cells = new Map(), merges = [];
  const set = (c, r, v, s, f) => { if (!cells.has(r)) cells.set(r, []); cells.get(r).push({ c, v, s, f }); };
  const merge = (from, to, r) => merges.push(`${col(from)}${r}:${col(to)}${r}`);
  const xmlCell = (r) => ({ c, v, s, f }) => {
    const head = `r="${col(c)}${r}" s="${s}"`;
    const formula = f ? `<f>${esc(f)}</f>` : '';
    if (typeof v === 'number') return `<c ${head}>${formula}<v>${v}</v></c>`;
    if (formula) return `<c ${head} t="str">${formula}<v>${esc(v)}</v></c>`;
    return `<c ${head} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  };
  const xml = (cols, heights) => {
    const rows = [...cells].sort((a, b) => a[0] - b[0]).map(([r, list]) => {
      const height = heights(r);
      return `<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ''}>${list.sort((a, b) => a.c - b.c).map(xmlCell(r)).join('')}</row>`;
    });
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${XMLNS.main}" xmlns:r="${XMLNS.rel}">`
      + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>'
      + `<cols>${cols.map(([from, to, width]) => `<col min="${from}" max="${to}" width="${width}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${rows.join('')}</sheetData>`
      + (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>'
      + '<pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/><drawing r:id="rId1"/></worksheet>';
  };
  return { set, merge, xml };
}

function sheetFor(records, year, name) {
  const { checkers, months } = breakdown(records, year);
  const names = [...checkers, 'Others'], n = checkers.length;
  const totals = names.map((_, i) => months.reduce((sum, m) => sum + m.counts[i], 0));
  const all = months.reduce((sum, m) => sum + m.total, 0);
  const have = months.filter((m) => m.total);

  const { set, merge, xml } = grid();
  const box = (c, r, v, s, f) => { set(c, r, v, s, f); merge(c, c + 1, r); };

  // lajur: B = bulan, kemudian setiap checker, Others, Total, beza, Top checker
  const C = { month: 1, first: 2, others: n + 2, total: n + 3, change: n + 4, top: n + 5 };
  const at = (c, r) => `${col(c)}${r}`;
  const named = n ? `${at(C.first, HEADER_ROW)}:${at(C.first + n - 1, HEADER_ROW)}` : '';

  set(1, 2, `QC Outgoing Checklist ${year} · Statistic Dashboard`, S.title);
  set(1, 3, 'Items checked per month and per checker · figures from the monthly sheets', S.note);

  // kad jumlah
  const busiest = have.reduce((a, b) => (b.total > a.total ? b : a), have[0]);
  const bestAt = n ? totals.slice(0, n).indexOf(Math.max(...totals.slice(0, n))) : -1;
  const monthAt = (m) => SHORT[Number(m.month.slice(5)) - 1];
  const totalRange = `${at(C.total, FIRST)}:${at(C.total, LAST)}`;
  box(1, 5, 'TOTAL ITEMS CHECKED', S.label);
  box(4, 5, 'MONTHLY AVERAGE', S.label);
  box(7, 5, 'BUSIEST MONTH', S.label);
  box(10, 5, 'TOP CHECKER', S.label);
  box(1, 6, all, S.big, at(C.total, TOTAL_ROW));
  box(4, 6, Math.round(all / have.length), S.big, `ROUND(AVERAGEIF(${totalRange},">0"),0)`);
  box(7, 6, monthAt(busiest), S.big, `INDEX(B${FIRST}:B${LAST},MATCH(MAX(${totalRange}),${totalRange},0))`);
  box(10, 6, checkers[bestAt] || '–', S.big,
    n ? `INDEX(${named},MATCH(MAX(${at(C.first, TOTAL_ROW)}:${at(C.first + n - 1, TOTAL_ROW)}),${at(C.first, TOTAL_ROW)}:${at(C.first + n - 1, TOTAL_ROW)},0))` : undefined);
  box(1, 7, `${have.length} month${have.length === 1 ? '' : 's'} with data · all checkers`, S.note);
  box(4, 7, 'items checked per month', S.note);
  box(7, 7, `${busiest.total} items checked`, S.note);
  box(10, 7, bestAt < 0 ? '' : `${totals[bestAt]} items · ${Math.round((totals[bestAt] / all) * 100)}% of total`, S.note);

  set(1, 9, 'Trends', S.section);

  // jadual bulanan
  set(1, HEADER_ROW - 1, 'Monthly breakdown · items checked by person', S.section);
  ['Month', ...names, 'Total', 'vs prev. month', 'Top checker'].forEach((t, i) => set(i + 1, HEADER_ROW, t, S.head));
  months.forEach((m, i) => {
    const r = FIRST + i, sheet = m.total ? `'${monthName(m.month)}'!` : '';
    set(C.month, r, SHORT[i], S.left);
    checkers.forEach((_, k) => set(C.first + k, r, m.counts[k], S.center,
      sheet && `COUNTIF(${sheet}$${CHECKER_COL}$2:$${CHECKER_COL}$5000,${col(C.first + k)}$${HEADER_ROW})`));
    set(C.others, r, m.counts[n], S.center, sheet && (n ? `${at(C.total, r)}-SUM(${at(C.first, r)}:${at(C.first + n - 1, r)})` : at(C.total, r)));
    set(C.total, r, m.total, S.total, sheet && `COUNTA(${sheet}$${DATE_COL}$2:$${DATE_COL}$5000)`);
    const before = months[i - 1]?.total;
    set(C.change, r, before && m.total ? m.total / before - 1 : '–', S.percent,
      i ? `IF(AND(${at(C.total, r - 1)}>0,${at(C.total, r)}>0),${at(C.total, r)}/${at(C.total, r - 1)}-1,"–")` : undefined);
    const own = m.counts.slice(0, n), best = n && Math.max(...own);
    const counts = n ? `${at(C.first, r)}:${at(C.first + n - 1, r)}` : '';
    set(C.top, r, best ? checkers[own.indexOf(best)] : '–', S.center,
      n ? `IF(MAX(${counts})>0,INDEX(${named},MATCH(MAX(${counts}),${counts},0)),"–")` : undefined);
  });
  set(C.month, TOTAL_ROW, `Total ${year}`, S.total);
  set(C.month, SHARE_ROW, 'Share of total', S.left);
  [...names, 'Total'].forEach((_, i) => {
    const c = C.first + i, value = i < names.length ? totals[i] : all;
    set(c, TOTAL_ROW, value, S.total, `SUM(${at(c, FIRST)}:${at(c, LAST)})`);
    set(c, SHARE_ROW, value / all, S.percent, `${at(c, TOTAL_ROW)}/$${col(C.total)}$${TOTAL_ROW}`);
  });
  set(1, SHARE_ROW + 2, '"Others" = joint checks such as LUQMAN/BASRIE, or no checker name.', S.note);

  // carta, merujuk jadual di atas
  const ref = (range) => `'${name}'!${range}`;
  const column = (c, from, to) => ref(`$${col(c)}$${from}:$${col(c)}$${to}`);
  const monthCats = { ref: column(C.month, FIRST, LAST), values: SHORT };
  const series = names.map((label, i) => ({
    color: i < n ? COLORS[i] : OTHERS,
    label: { ref: ref(`$${col(C.first + i)}$${HEADER_ROW}`), values: [label] },
    cats: monthCats,
    vals: { ref: column(C.first + i, FIRST, LAST), values: months.map((m) => m.counts[i]) },
  })).slice(0, totals[n] ? n + 1 : n);
  const charts = [{
    from: [1, 9], to: [6, 26],
    xml: chart('Items checked per month', barChart([{
      color: COLORS[0], label: { ref: ref(`$${col(C.total)}$${HEADER_ROW}`), values: ['Total'] }, cats: monthCats,
      vals: { ref: column(C.total, FIRST, LAST), values: months.map((m) => m.total) },
    }], 'clustered'), false),
  }];
  if (series.length) {
    const lastCol = C.first + series.length - 1;
    const rowRef = (r) => ref(`$${col(C.first)}$${r}:$${col(lastCol)}$${r}`);
    charts.push({
      from: [7, 9], to: [12, 26],
      xml: chart(`Share of items by checker (${year})`, doughnutChart({
        label: { ref: ref(`$${col(C.month)}$${TOTAL_ROW}`), values: [`Total ${year}`] },
        cats: { ref: rowRef(HEADER_ROW), values: names.slice(0, series.length) },
        vals: { ref: rowRef(TOTAL_ROW), values: totals.slice(0, series.length) },
      }, series.map((s) => s.color))),
    }, { from: [1, 27], to: [6, 44], xml: chart('Monthly workload by checker', barChart(series, 'stacked')) },
    { from: [7, 27], to: [12, 44], xml: chart('Checker trend through the year', lineChart(series)) });
  }

  const raw = xml([[1, 1, 2], [2, 2, 16], [3, Math.max(13, C.top + 1), 14]], (r) => (r === 2 ? 24 : r === 6 ? 32 : r === HEADER_ROW ? 20 : 0));
  return { name, raw, charts };
}

// Sheet STATISTIC: satu blok setiap bulan (jalur bulan, carta, jadual kiraan), 5 bulan menurun setiap lajur
const BLOCK = 12; // 9 lajur carta + nama + kiraan + jarak
const DOWN = 5;

function statSheet(records, year, name) {
  const byMonth = new Map();
  for (const r of records) {
    if (!r.date.startsWith(year)) continue;
    const key = r.date.slice(0, 7);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(r);
  }
  // nama seperti ditulis, termasuk kerja bersama ("LUQMAN/BASRIE"); tanpa nama = "(blank)"
  const months = [...byMonth].sort().map(([key, list]) => {
    const counts = new Map();
    for (const r of list) {
      const who = String(r.checker || '').toUpperCase().replace(/\s+/g, ' ').trim();
      if (who) counts.set(who, (counts.get(who) || 0) + 1);
    }
    const named = [...counts].sort((a, b) => a[0].localeCompare(b[0]));
    const blank = list.length - named.reduce((sum, [, n]) => sum + n, 0);
    return { key, named, rows: blank ? [...named, ['(blank)', blank]] : named };
  });

  const { set, merge, xml } = grid();
  const across = Math.max(1, Math.ceil(months.length / DOWN));
  const high = Math.max(17, ...months.map((m) => m.rows.length + 4));
  set(1, 1, `STATISTIC ${year} · Items checked by person, per month`, S.band);
  for (let c = 2; c < across * BLOCK; c++) set(c, 1, '', S.band);
  merge(1, across * BLOCK - 1, 1);

  const charts = months.map(({ key, named, rows }, i) => {
    const left = 1 + Math.floor(i / DOWN) * BLOCK, top = 2 + (i % DOWN) * high;
    const who = left + 9, count = left + 10, first = top + 2, last = top + 1 + rows.length;
    const sheet = `'${monthName(key)}'!`;
    const title = new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    set(left, top, title, S.month);
    for (let c = left + 1; c < left + 9; c++) set(c, top, '', S.month);
    merge(left, left + 8, top);
    set(who, top + 1, 'Checked by', S.total);
    set(count, top + 1, 'Count', S.total);
    rows.forEach(([label, value], k) => {
      const r = first + k;
      set(who, r, label, S.left);
      set(count, r, value, S.center, k < named.length
        ? `COUNTIF(${sheet}$${CHECKER_COL}$2:$${CHECKER_COL}$5000,${col(who)}${r})`
        : `COUNTA(${sheet}$${DATE_COL}$2:$${DATE_COL}$5000)${named.length ? `-SUM(${col(count)}${first}:${col(count)}${r - 1})` : ''}`);
    });
    const range = (c, from, to) => `'${name}'!$${col(c)}$${from}:$${col(c)}$${to}`;
    return {
      from: [left, top], to: [left + 9, top + 15],
      xml: chart('Items checked by person', barChart([{
        color: '4F46E5', label: { ref: `'${name}'!$${col(count)}$${top + 1}`, values: ['Count'] },
        cats: { ref: range(who, first, last), values: rows.map((r) => r[0]) },
        vals: { ref: range(count, first, last), values: rows.map((r) => r[1]) },
      }], 'clustered', true), false),
    };
  });

  const cols = [[1, 1, 2]];
  for (let k = 0; k < across; k++) {
    const from = 2 + k * BLOCK; // nombor lajur Excel (A = 1)
    cols.push([from, from + 8, 9], [from + 9, from + 9, 18], [from + 10, from + 10, 9], [from + 11, from + 11, 3]);
  }
  const raw = xml(cols, (r) => (r === 1 ? 34 : (r - 2) % high === 0 && r > 1 ? 24 : 0));
  return { name, raw, charts };
}

// ---------- XML carta ----------
const strings = ({ ref, values }) => `<c:strRef><c:f>${esc(ref)}</c:f><c:strCache><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>`;
const numbers = ({ ref, values }) => `<c:numRef><c:f>${esc(ref)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef>`;
const fill = (color) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
const series = (s, i, look, extra = '', after = '') => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${strings(s.label)}</c:tx>${look}${extra}<c:cat>${strings(s.cats)}</c:cat><c:val>${numbers(s.vals)}</c:val>${after}</c:ser>`;

const AXES = '<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="2"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>'
  + `<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350">${fill('E3E6EA')}</a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;

// nombor di atas setiap bar
const VALUES = '<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>';

const barChart = (list, grouping, labels = false) => `<c:barChart><c:barDir val="col"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>`
  + list.map((s, i) => series(s, i, `<c:spPr>${fill(s.color)}</c:spPr>`, `<c:invertIfNegative val="0"/>${labels ? VALUES : ''}`)).join('')
  + `<c:gapWidth val="60"/>${grouping === 'stacked' ? '<c:overlap val="100"/>' : ''}<c:axId val="1"/><c:axId val="2"/></c:barChart>${AXES}`;

const lineChart = (list) => '<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>'
  + list.map((s, i) => series(s, i, `<c:spPr><a:ln w="25400">${fill(s.color)}</a:ln></c:spPr>`,
    `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(s.color)}<a:ln>${fill(s.color)}</a:ln></c:spPr></c:marker>`, '<c:smooth val="0"/>')).join('')
  + `<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>${AXES}`;

const doughnutChart = (s, colors) => '<c:doughnutChart><c:varyColors val="1"/>'
  + series(s, 0, '', colors.map((color, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr>${fill(color)}<a:ln w="25400">${fill('FFFFFF')}</a:ln></c:spPr></c:dPt>`).join('')
    + '<c:dLbls><c:numFmt formatCode="0%" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="0"/></c:dLbls>')
  + '<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>';

function chart(title, plot, legend = true) {
  const text = `<a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1200" b="1"/><a:t>${esc(title)}</a:t></a:r>`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${XMLNS.rel}">`
    + `<c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p>${text}</a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    + `<c:plotArea><c:layout/>${plot}</c:plotArea>`
    + (legend ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : '')
    + '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';
}

// sepasang sheet setiap tahun yang ada data; yang terbaru bernama "DASHBOARD" dan "STATISTIC"
const dashboardSheets = (records) => yearsOf(records).flatMap((year, i) => {
  const suffix = i ? ` ${year.slice(2)}` : '';
  return [sheetFor(records, year, `DASHBOARD${suffix}`), statSheet(records, year, `STATISTIC${suffix}`)];
});

module.exports = { dashboardSheets };
