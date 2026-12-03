// Rekod semakan QC: satu rekod setiap session, lajur sama seperti Excel "Summary Checklist".
// Disimpan berasingan, jadi tak hilang bila gambar atau session dipadam.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

// [kunci, tajuk lajur Excel, lebar lajur] — lebar ikut fail asal
const COLUMNS = [
  ['date', 'Date Checked', 19], ['model', 'Model', 19.14], ['wo', 'Work Order', 18.29], ['serial', 'Serial Number', 36.57], ['qty', 'Qty', 6],
  ['customer', 'Customer', 59.43], ['so', 'S/O', 11], ['dept', 'Department', 12.86], ['received', 'Receive Check Time', 12.86],
  ['start', 'Start Check Time', 12.86], ['finish', 'Finish Check Time', 12.86], ['checker', 'Checked by', 14.57], ['remark', 'Remark', 68],
];
const FIELDS = COLUMNS.map(([key]) => key);
const TIMES = new Set(['received', 'start', 'finish']);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'June', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
const KEEP_BACKUPS = 14;

function clean(key, value) {
  const s = String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (key === 'date') return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) ? s : '';
  if (TIMES.has(key)) return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : '';
  return s.slice(0, key === 'remark' ? 500 : 120);
}

const byDate = (a, b) => `${a.date} ${a.received}`.localeCompare(`${b.date} ${b.received}`) || a.created - b.created;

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
    // keputusan checklist (OK / REJECT / ON HOLD); bukan lajur Excel dan hanya server yang tetapkan
    setStatus: (id, status) => change((all) => {
      const changed = !!all[id] && (all[id].status || '') !== status;
      if (changed) Object.assign(all[id], { status, updated: Date.now() });
      return { changed, value: null };
    }),
    remove: (id) => change((all) => {
      const had = Object.hasOwn(all, id);
      delete all[id];
      return { changed: had, value: had };
    }),
  };
}

// format macam yang ditaip dalam Excel asal: 02.01.2026 dan 12.50pm
const dateText = (d) => (d ? d.split('-').reverse().join('.') : '');
const timeText = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}.${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
};
const cellOf = (r, key) => {
  if (key === 'date') return dateText(r.date);
  if (TIMES.has(key)) return timeText(r[key]);
  if (key === 'qty' && /^\d{1,6}$/.test(r.qty)) return Number(r.qty);
  return r[key] || '';
};

// satu sheet setiap bulan ("Jan 26"); month = 'YYYY-MM' untuk satu bulan sahaja
function monthSheets(records, month) {
  const groups = new Map();
  for (const r of records) {
    const key = r.date.slice(0, 7);
    if (month && key !== month) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups].sort().map(([key, list]) => ({
    name: key ? `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(2, 4)}` : 'No date',
    widths: COLUMNS.map((c) => c[2]),
    rows: [COLUMNS.map((c) => c[1]), ...list.map((r) => FIELDS.map((k) => cellOf(r, k)))],
  }));
}

module.exports = { recordStore, monthSheets };
