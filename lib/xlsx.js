// Penulis .xlsx ringkas: fail xlsx cuma ZIP berisi XML, jadi guna archiver yang sedia ada.
const archiver = require('archiver');

const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (i) => String.fromCharCode(65 + i); // cukup sampai lajur Z

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

// Calibri 11, semua bergaris; tajuk tebal hitam atas jingga atau kuning
// 1 = tajuk jingga, 2 = tajuk kuning, 3/4/5 = isi kiri/kanan/tengah
const xf = (font, fill, horizontal) => `<xf fontId="${font}" fillId="${fill}" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">`
  + `<alignment horizontal="${horizontal}" vertical="center" wrapText="1"/></xf>`;
const solid = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/></patternFill></fill>`;
const HEAD_STYLE = { orange: 1, yellow: 2 };
const BODY_STYLE = { left: 3, right: 4, center: 5 };
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}">`
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid('C65911')}${solid('FFC000')}</fills>`
  + '<borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders>'
  + '<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf/>'
  + xf(1, 2, 'center') + xf(1, 3, 'center') + xf(0, 0, 'left') + xf(0, 0, 'right') + xf(0, 0, 'center')
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// nombor kekal nombor; selain itu disimpan sebagai teks (sifar di depan tak hilang, tak dikira sebagai formula)
// head: warna tajuk setiap lajur; align: jajaran isi; merges: [lajur, baris pertama, baris akhir] (kiraan dari 0)
function sheetXml({ widths, rows, head = [], align = [], merges = [] }) {
  const cell = (v, c, r) => {
    const style = r ? BODY_STYLE[align[c]] || BODY_STYLE.center : HEAD_STYLE[head[c]] || HEAD_STYLE.orange;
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

// sheets: [{ name, widths, rows }], baris pertama = tajuk. Hantar terus ke stream.
function writeXlsx(out, sheets) {
  const zip = archiver('zip');
  zip.on('error', () => out.destroy());
  zip.pipe(out);
  const add = (name, xml) => zip.append(xml, { name });
  add('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>`
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join('')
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
  sheets.forEach((s, i) => add(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)));
  zip.finalize();
}

module.exports = { writeXlsx };
