// Rekod semakan QC: satu rekod setiap session, lajur sama seperti Excel "Summary Checklist".
// Disimpan berasingan, jadi tak hilang bila gambar atau session dipadam.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

// ruang yang disimpan dalam setiap rekod
const FIELDS = ['date', 'model', 'wo', 'serial', 'qty', 'customer', 'so', 'dept', 'received', 'start', 'finish', 'pic', 'checklist', 'checker', 'remark'];
// lajur Excel: [kunci, tajuk, lebar, jajaran] — ikut format sheet LKL
const COLUMNS = [
  ['date', 'Date Checked', 16, 'left'], ['model', 'Model', 19, 'left'], ['wo', 'Work Order', 15, 'left'], ['serial', 'Serial Number', 29, 'left'],
  ['qty', 'Qty', 9, 'right'], ['customer', 'Customer', 42, 'left'], ['so', 'S/O', 9, 'right'], ['dept', 'Department', 12, 'center'],
  ['received', 'CALL TIME', 9, 'center'], ['start', 'CHECK', 9, 'center'], ['finish', 'DONE', 9, 'center'],
  ['pic', 'PIC', 9, 'center'], ['checklist', 'CHECKLIST', 12, 'center'],
];
// lajur untuk export "All": ikut fail "Summary Checklist" yang ada sheet DASHBOARD (ada Checked by dan Remark)
const ALL_COLUMNS = [
  ['date', 'Date Checked', 14, 'left'], ['model', 'Model', 19, 'left'], ['wo', 'Work Order', 15, 'left'], ['serial', 'Serial Number', 29, 'left'],
  ['qty', 'Qty', 7, 'right'], ['customer', 'Customer', 42, 'left'], ['so', 'S/O', 9, 'right'], ['dept', 'Department', 13, 'center'],
  ['received', 'Receive Check Time', 13, 'center'], ['start', 'Start Check Time', 13, 'center'], ['finish', 'Finish Check Time', 13, 'center'],
  ['checker', 'Checked by', 14, 'center'], ['remark', 'Remark', 30, 'left'],
];
const TIMES = new Set(['received', 'start', 'finish']);
const TICKS = new Set(['pic', 'checklist']); // '1' = bertanda, '0' = dibuang tanda sendiri, '' = belum
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'June', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
const KEEP_BACKUPS = 14;

function clean(key, value) {
  const s = String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (key === 'date') return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) ? s : '';
  if (TIMES.has(key)) return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : '';
  if (TICKS.has(key)) return s === '1' || s === '0' ? s : '';
  if (key === 'qty') return /^\d{1,6}$/.test(s) ? s : '';
  return s.slice(0, key === 'remark' ? 500 : 120);
}

const order = (r) => `${r.date} ${r.received} ${r.start} ${r.finish}`;
const byDate = (a, b) => order(a).localeCompare(order(b)) || a.created - b.created;

function recordStore(dir) {
  const file = path.join(dir, 'records.json');
  let cache = null, queue = Promise.resolve();

  async function read() {
    if (cache) return cache;
    try { cache = JSON.parse(await fsp.readFile(file, 'utf8')); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e; // fail rosak: jangan sekali-kali ditimpa dengan senarai kosong
      cache = {};
    }
    return cache;
  }
  // sebelum ubahan pertama setiap hari, simpan salinan keadaan sebelumnya
  async function backup() {
    const copy = path.join(dir, `records-${new Date().toISOString().slice(0, 10)}.json`);
    try { await fsp.copyFile(file, copy, fs.constants.COPYFILE_EXCL); }
    catch (e) { if (e.code === 'EEXIST' || e.code === 'ENOENT') return; throw e; }
    const old = (await fsp.readdir(dir)).filter((n) => /^records-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().slice(0, -KEEP_BACKUPS);
    await Promise.all(old.map((n) => fsp.rm(path.join(dir, n), { force: true })));
  }
  async function write(all) {
    await fsp.mkdir(dir, { recursive: true });
    await backup();
    await fsp.writeFile(`${file}.tmp`, JSON.stringify(all));
    await fsp.rename(`${file}.tmp`, file);
  }
  // ubahan beratur supaya dua telefon tak tindih satu sama lain
  function change(fn) {
    const run = queue.then(async () => {
      const all = await read();
      const { changed, value } = fn(all);
      if (changed) await write(all).catch((e) => { cache = null; throw e; });
      return value;
    });
    queue = run.catch(() => {});
    return run;
  }

  return {
    get: async (id) => (await read())[id] || null,
    list: async () => Object.values(await read()).sort(byDate),
    // set: timpa; fill: isi yang masih kosong sahaja; base: { date, received } untuk rekod baru (null = jangan buat baru)
    update: (id, { set, fill, base }) => change((all) => {
      let r = all[id];
      let changed = false;
      if (!r) {
        if (!base) return { changed, value: null };
        r = all[id] = { id, created: Date.now(), ...Object.fromEntries(FIELDS.map((k) => [k, clean(k, base[k])])) };
        changed = true;
      }
      for (const k of FIELDS) {
        let v = null;
        if (set && Object.hasOwn(set, k)) v = clean(k, set[k]);
        else if (fill && Object.hasOwn(fill, k) && !r[k]) v = clean(k, fill[k]);
        if (v !== null && v !== r[k]) { r[k] = v; changed = true; }
      }
      if (changed) r.updated = Date.now();
      return { changed, value: r };
    }),
    // keputusan checklist (OK / REJECT / ON HOLD), hanya server yang tetapkan;
    // checklist: tanda lajur CHECKLIST bila ditandatangani / dibuka semula (undefined = biar)
    setStatus: (id, status, checklist) => change((all) => {
      const r = all[id];
      const next = { status, ...(checklist === undefined ? {} : { checklist }) };
      const changed = !!r && Object.entries(next).some(([k, v]) => (r[k] || '') !== v);
      if (changed) Object.assign(r, next, { updated: Date.now() });
      return { changed, value: null };
    }),
    remove: (id) => change((all) => {
      const had = Object.hasOwn(all, id);
      delete all[id];
      return { changed: had, value: had };
    }),
  };
}

// format macam sheet asal: 02.01.2026 dan 12:50PM
const dateText = (d) => (d ? d.split('-').reverse().join('.') : '');
const timeText = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'AM' : 'PM'}`;
};
const cellOf = (r, key) => {
  if (key === 'date') return dateText(r.date);
  if (TIMES.has(key)) return timeText(r[key]);
  if (TICKS.has(key)) return r[key] === '1' ? '\u2611' : '\u2610'; // kotak bertanda / kosong
  if ((key === 'qty' || key === 'so') && /^[1-9]\d{0,8}$/.test(r[key])) return Number(r[key]);
  return r[key] || '';
};

// baris berturutan pada tarikh sama dengan masa yang serupa = satu kumpulan: sel masa digabungkan
function timeMerges(list, rows, columns) {
  const same = (r) => [r.date, r.received, r.start, r.finish].join('|');
  const merges = [];
  for (let i = 0, j; i < list.length; i = j) {
    for (j = i + 1; j < list.length && same(list[j]) === same(list[i]); j++);
    if (j - i < 2) continue;
    columns.forEach(([key], c) => {
      if (!TIMES.has(key) || !list[i][key]) return;
      for (let k = i + 1; k < j; k++) rows[k + 1][c] = ''; // +1: baris tajuk
      merges.push([c, i + 1, j]); // [lajur, baris pertama, baris akhir], kiraan dari 0
    });
  }
  return merges;
}

const monthName = (key) => `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(2, 4)}`;

// satu sheet setiap bulan ("Jan 26"); month = 'YYYY-MM' untuk satu bulan sahaja
function monthSheets(records, month, columns = COLUMNS) {
  const groups = new Map();
  for (const r of records) {
    const key = r.date.slice(0, 7);
    if (month && key !== month) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups].sort().map(([key, list]) => {
    const rows = [columns.map((c) => c[1]), ...list.map((r) => columns.map((c) => cellOf(r, c[0])))];
    return {
      name: key ? monthName(key) : 'No date',
      widths: columns.map((c) => c[2]),
      align: columns.map((c) => c[3]),
      merges: timeMerges(list, rows, columns),
      rows,
    };
  });
}

module.exports = { recordStore, monthSheets, monthName, ALL_COLUMNS };
