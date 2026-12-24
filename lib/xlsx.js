// Penulis .xlsx ringkas: fail xlsx cuma ZIP berisi XML, jadi guna archiver yang sedia ada.
const archiver = require('archiver');

const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (i) => (i < 26 ? '' : col(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26)); // 0 = A, 26 = AA

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

// Calibri 11, semua bergaris; tajuk tebal hitam atas jingga
// 1 = tajuk, 2/3/4 = isi kiri/kanan/tengah; 5 ke atas untuk sheet DASHBOARD dan STATISTIC (lib/xlsxdash.js)
const xf = (font, fill, horizontal) => `<xf fontId="${font}" fillId="${fill}" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">`
  + `<alignment horizontal="${horizontal}" vertical="center" wrapText="1"/></xf>`;
const plain = (font, horizontal, border = 0, numFmt = 0) => `<xf numFmtId="${numFmt}" fontId="${font}" fillId="0" borderId="${border}" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">`
  + `<alignment horizontal="${horizontal}" vertical="center"/></xf>`;
const font = (size, extra = '') => `<font>${extra}<sz val="${size}"/><name val="Calibri"/></font>`;
const solid = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/></patternFill></fill>`;
const HEAD_STYLE = 1;
const BODY_STYLE = { left: 2, right: 3, center: 4 };
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}">`
  // 0 biasa, 1 tebal, 2 tajuk, 3 nombor besar, 4 nota kelabu, 5 label kad, 6/7 tulisan putih (jalur STATISTIC)
  + `<fonts count="8">${font(11)}${font(11, '<b/>')}${font(16, '<b/>')}${font(22, '<b/>')}${font(10, '<color rgb="FF6B7280"/>')}${font(10, '<b/><color rgb="FF6B7280"/>')}${font(20, '<b/><color rgb="FFFFFFFF"/>')}${font(13, '<b/><color rgb="FFFFFFFF"/>')}</fonts>`
  + `<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid('C65911')}${solid('0F172A')}${solid('4F46E5')}</fills>`
  + '<borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders>'
  + '<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="14"><xf/>'
  + xf(1, 2, 'center') + xf(0, 0, 'left') + xf(0, 0, 'right') + xf(0, 0, 'center')
  // 5 tajuk, 6 nombor kad, 7 label kad, 8 peratus, 9 nota, 10 jumlah, 11 tajuk bahagian
  + plain(2, 'left') + plain(3, 'left') + plain(5, 'left') + plain(0, 'center', 1, 9) + plain(4, 'left') + plain(1, 'center', 1) + plain(1, 'left')
  // 12 jalur tajuk STATISTIC, 13 jalur bulan
  + [[6, 3], [7, 4]].map(([f, fill]) => `<xf fontId="${f}" fillId="${fill}" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>`).join('')
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// nombor kekal nombor; selain itu disimpan sebagai teks (sifar di depan tak hilang, tak dikira sebagai formula)
// align: jajaran isi; merges: [lajur, baris pertama, baris akhir] (kiraan dari 0)
function sheetXml({ widths, rows, align = [], merges = [] }) {
  const cell = (v, c, r) => {
    const style = r ? BODY_STYLE[align[c]] || BODY_STYLE.center : HEAD_STYLE;
    const at = `r="${col(c)}${r + 1}" s="${style}"`;
    return typeof v === 'number' ? `<c ${at}><v>${v}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  };
  return `${HEAD}<worksheet xmlns="${MAIN}">`
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    + `<sheetData>${rows.map((row, r) => `<row r="${r + 1}"${r ? '' : ' ht="31.5" customHeight="1"'}>${row.map((v, c) => cell(v, c, r)).join('')}</row>`).join('')}</sheetData>`
    + (merges.length ? `<mergeCells count="${merges.length}">${merges.map(([c, from, to]) => `<mergeCell ref="${col(c)}${from + 1}:${col(c)}${to + 1}"/>`).join('')}</mergeCells>` : '')
    + '</worksheet>';
}

const relations = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
  + list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join('') + '</Relationships>';

// charts: [{ from: [lajur, baris], to: [lajur, baris], xml }] (kiraan dari 0)
function drawingXml(charts) {
  const point = (tag, [c, r]) => `<xdr:${tag}><xdr:col>${c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
  return `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
    + charts.map((c, i) => `<xdr:twoCellAnchor editAs="oneCell">${point('from', c.from)}${point('to', c.to)}`
      + `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>`
      + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">'
      + `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${REL}" r:id="rId${i + 1}"/>`
      + '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>').join('')
    + '</xdr:wsDr>';
}

// sheets: [{ name, widths, rows }], baris pertama = tajuk; atau [{ name, raw, charts }] untuk sheet siap.
// Hantar terus ke stream.
function writeXlsx(out, sheets) {
  const drawn = sheets.filter((s) => s.charts?.length);
  const chartCount = drawn.reduce((sum, s) => sum + s.charts.length, 0);
  const zip = archiver('zip');
  zip.on('error', () => out.destroy());
  zip.pipe(out);
  const add = (name, xml) => zip.append(xml, { name });
  add('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>`
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join('')
    + drawn.map((_, i) => `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('')
    + Array.from({ length: chartCount }, (_, i) => `<Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('')
    + '</Types>');
  add('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>`
    + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
    + '</sheets></workbook>');
  add('xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  add('xl/styles.xml', STYLES);
  let drawing = 0, chart = 0;
  sheets.forEach((s, i) => {
    add(`xl/worksheets/sheet${i + 1}.xml`, s.raw || sheetXml(s));
    if (!s.charts?.length) return;
    const d = ++drawing, first = chart + 1;
    add(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, relations([['drawing', `../drawings/drawing${d}.xml`]]));
    add(`xl/drawings/drawing${d}.xml`, drawingXml(s.charts));
    add(`xl/drawings/_rels/drawing${d}.xml.rels`, relations(s.charts.map((_, k) => ['chart', `../charts/chart${first + k}.xml`])));
    for (const c of s.charts) add(`xl/charts/chart${++chart}.xml`, c.xml);
  });
  zip.finalize();
}

module.exports = { writeXlsx, esc, col, XMLNS: { main: MAIN, rel: REL } };
