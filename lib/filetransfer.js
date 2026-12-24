const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const archiver = require('archiver');
const { addTakenTime } = require('./exif');
const { videoTakenAt } = require('./videotime');
const { recordStore, monthSheets, ALL_COLUMNS } = require('./records');
const { summary } = require('./dashboard');
const { dashboardSheets } = require('./xlsxdash');
const { writeXlsx } = require('./xlsx');
const { qcStore } = require('./qc');
const { userStore, accounts } = require('./users');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data', 'filetransfer');
const MAX_BYTES = 8 * 1024 * 1024; // per gambar
const MAX_VIDEO_BYTES = Number(process.env.MAX_VIDEO_MB || 500) * 1024 * 1024; // per video
const CHUNK_BYTES = 6 * 1024 * 1024; // had satu potongan (page hantar 5MB; Cloudflare hadkan ~100MB per request)
const DISK_RESERVE = Number(process.env.DISK_RESERVE_MB || 500) * 1024 * 1024; // ruang disk yang mesti tinggal
const PART_TTL_MS = 6 * 3600 * 1000; // upload video yang terbengkalai
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 100);
const TTL_MS = Number(process.env.SESSION_TTL_HOURS || 168) * 3600 * 1000; // belum dimuat turun: 7 hari dari dibuat
const DOWNLOADED_TTL_MS = Number(process.env.DOWNLOADED_TTL_HOURS || 48) * 3600 * 1000; // semua fail dah dimuat turun

const ID_RE = /^[a-f0-9]{32}$/;
// .jpg = gambar dari kamera app; .att = lampiran (apa-apa fail, nama asal disimpan di sebelahnya)
const NAME_RE = /^[a-f0-9]{16}\.(jpg|mp4|mov|m4v|webm|3gp|att)$/;
const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'webm', '3gp']);
const isPhoto = (name) => name.endsWith('.jpg');
const isFile = (name) => name.endsWith('.att');
const isVideo = (name) => !isPhoto(name) && !isFile(name);
// lampiran jenis ini sahaja boleh dipaparkan terus; yang lain (cth. HTML, SVG) hanya boleh dimuat turun
const IMAGE_EXT = { '.jpg': 'jpg', '.jpeg': 'jpg', '.png': 'png', '.gif': 'gif', '.webp': 'webp' };
const ADMIN_PAGE = path.join(__dirname, '..', 'public', 'admin.html');
const PAGE = path.join(__dirname, '..', 'public', 'filetransfer.html');
const QC_PAGE = path.join(__dirname, '..', 'public', 'qc.html');
const SHARE_PAGE = path.join(__dirname, '..', 'public', 'share.html');

const dirOf = (id) => path.join(DATA_DIR, id);
const metaOf = (id) => path.join(dirOf(id), 'meta.json');

async function readMeta(id) {
  try { return JSON.parse(await fsp.readFile(metaOf(id), 'utf8')); } catch { return null; }
}
// tulis ke fail sementara dahulu: meta yang separuh siap akan nampak rosak dan session terpadam
async function writeMeta(id, m) {
  const tmp = `${metaOf(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(m));
  // Windows tolak rename kalau fail tengah dibaca: cuba lagi sekejap
  for (let tries = 0; ; tries++) {
    try { return await fsp.rename(tmp, metaOf(id)); }
    catch (e) {
      if (e.code !== 'EPERM' || tries >= 5) { await fsp.rm(tmp, { force: true }); throw e; }
      await new Promise((r) => setTimeout(r, 40));
    }
  }
}
// ubahan meta beratur supaya tak tindih; null kalau session dah tiada
let metaQueue = Promise.resolve();
function updateMeta(id, change) {
  const run = metaQueue.then(async () => {
    const m = await readMeta(id);
    if (!m) return null;
    await change(m);
    await writeMeta(id, m);
    return m;
  });
  metaQueue = run.catch(() => {});
  return run;
}
// bila session akan dipadam sendiri
const expiresAt = (m) => (m.downloadedAt ? m.downloadedAt + DOWNLOADED_TTL_MS : Math.max(m.created + TTL_MS, m.keepUntil || 0));
// kira semula selepas muat turun, upload atau padam fail: "downloaded" = setiap fail yang ada dah dimuat turun
const settle = (id, got = []) => updateMeta(id, async (m) => {
  const files = await fsp.readdir(dirOf(id));
  const media = files.filter((n) => NAME_RE.test(n));
  const have = new Set([...(m.got || []), ...got]);
  m.got = media.filter((n) => have.has(n));
  if (media.length && m.got.length === media.length && !files.some((n) => n.endsWith('.part'))) m.downloadedAt ||= Date.now();
  else if (m.downloadedAt) { // ada fail baru: balik jadi session biasa, tapi tak dipadam lebih awal daripada tadi
    m.keepUntil = m.downloadedAt + DOWNLOADED_TTL_MS;
    delete m.downloadedAt;
  }
}).catch((e) => console.error('settle error', e));

// gambar kecil untuk galeri, disimpan sebelah gambar asal (nama fail tak dikira sebagai gambar)
const thumbOf = (file) => `${file}.thumb`;
const MAX_THUMB_BYTES = 300 * 1024;
const labelFile = (file) => `${file}.label`; // nama asal lampiran
const originalOf = (id, name) => fsp.readFile(labelFile(path.join(dirOf(id), name)), 'utf8').catch(() => 'file');
const removeMedia = (id, name) => {
  const file = path.join(dirOf(id), name);
  return Promise.all([file, thumbOf(file), labelFile(file)].map((f) => fsp.rm(f, { force: true })));
};

// gambar, video dan lampiran
async function listPhotos(id) {
  const names = (await fsp.readdir(dirOf(id))).filter((n) => NAME_RE.test(n)).sort();
  return Promise.all(names.map(async (name) => ({
    name, size: (await fsp.stat(path.join(dirOf(id), name))).size,
    ...(isFile(name) ? { original: await originalOf(id, name) } : {}),
  })));
}

async function removeIfEmptyAndDone(id) {
  const m = await readMeta(id);
  // fail .part = video sedang diupload, jangan padam session dulu
  const files = await fsp.readdir(dirOf(id)).catch(() => []);
  if (m?.done && !files.some((n) => NAME_RE.test(n) || n.endsWith('.part'))) {
    await fsp.rm(dirOf(id), { recursive: true, force: true });
  }
}

async function sweep() {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    for (const id of await fsp.readdir(DATA_DIR)) {
      if (!ID_RE.test(id)) continue;
      const m = await readMeta(id);
      if (!m || Date.now() > expiresAt(m)) { await fsp.rm(dirOf(id), { recursive: true, force: true }); continue; }
      for (const n of await fsp.readdir(dirOf(id))) {
        if (!n.endsWith('.part')) continue;
        const file = path.join(dirOf(id), n);
        if (Date.now() - (await fsp.stat(file)).mtimeMs > PART_TTL_MS) {
          await fsp.rm(file, { force: true });
          await fsp.rm(labelFile(file.replace(/\.part$/, '')), { force: true });
          await settle(id);
          await removeIfEmptyAndDone(id);
        }
      }
    }
  } catch (e) { console.error('sweep error', e); }
}
setInterval(sweep, 3600 * 1000).unref();
sweep();

const router = express.Router();
const noStore = (res) => res.set('Cache-Control', 'private, no-store');

// service worker: supaya app boleh dibuka tanpa line
router.get('/sw.js', (_req, res) => {
  res.set('Service-Worker-Allowed', '/filetransfer');
  noStore(res);
  res.sendFile(path.join(__dirname, '..', 'public', 'sw.js'), { cacheControl: false });
});
// maskot pembantu; no-cache supaya versi baru terus sampai selepas deploy
router.get('/mascot.js', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '..', 'public', 'mascot.js'), { cacheControl: false });
});
router.get(['/', '/records', '/s/:id'], (_req, res) => { noStore(res); res.sendFile(PAGE); });
// checklist, report dan settings
router.get(['/check/:id', '/report/:id', '/settings', '/dashboard'], (_req, res) => { noStore(res); res.sendFile(QC_PAGE); });
router.get('/admin', (_req, res) => { noStore(res); res.sendFile(ADMIN_PAGE); });

// Fail OCR (PaddleOCR) untuk dimuat turun oleh telefon. Bacaan berlaku dalam telefon, bukan di server.
router.use('/barcode', express.static(path.join(__dirname, '..', 'public', 'barcode'), { maxAge: '30d', index: false }));
router.use('/ocr', express.static(path.join(__dirname, '..', 'public', 'ocr'), { maxAge: '30d', index: false }));

// ---------- Akaun: setiap orang log masuk sendiri (lib/users.js) ----------
const users = userStore(DATA_DIR);
const idsIn = async () => (await fsp.readdir(DATA_DIR).catch(() => [])).filter((n) => ID_RE.test(n));
const auth = accounts(users, { setupCode: process.env.ACCESS_PIN || '', sessionIds: idsIn, recordIds: async () => (await records.list()).map((r) => r.id) });
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
// master admin nampak semua; pengguna lain hanya yang dia punya
const canSee = (user, id) => user.role === 'admin' || users.owner(id) === user.id;
// tapis senarai ikut pemilik; master admin dapat nama pemilik sekali (kecuali yang dia sendiri punya)
function visibleTo(user) {
  const owners = users.owners(), names = user.role === 'admin' ? users.names() : null;
  return {
    has: (id) => !!names || owners.get(id) === user.id,
    label: (id) => (names && owners.get(id) !== user.id ? { owner: names.get(owners.get(id)) || '(deleted user)' } : {}),
  };
}

// ---------- Link kongsi: satu session sahaja, tanpa PIN, lihat dan muat turun sahaja ----------
// link = <id session>.<kunci rawak>. Mati bila session dipadam atau owner tekan "Stop sharing".
// Muat turun melalui link ini tak ubah apa-apa pada session (tak mula kiraan 48 jam).
async function openShare(link) {
  const m = /^([a-f0-9]{32})\.([A-Za-z0-9_-]{32})$/.exec(link);
  const meta = m && await readMeta(m[1]);
  if (!meta?.share || Date.now() > expiresAt(meta)) return null;
  return crypto.timingSafeEqual(sha(m[2]), sha(meta.share)) ? { id: m[1], meta } : null;
}
router.use('/share/:link', (_req, res, next) => {
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  next();
});
router.get('/share/:link', (_req, res) => res.sendFile(SHARE_PAGE, { cacheControl: false }));
const shared = (handler) => async (req, res, next) => {
  try {
    const found = await openShare(req.params.link);
    if (!found) return res.status(404).json({ error: 'This link has expired.' });
    await handler(req, res, found);
  } catch (e) { next(e); }
};
router.get('/share/:link/info', shared(async (_req, res, { id, meta }) => {
  res.json({ name: meta.name || '', created: meta.created, expiresAt: expiresAt(meta), files: await listPhotos(id), hasReport: !!(await signedReport(id)) });
}));

// laporan QC untuk penerima link: hanya checklist yang sudah ditandatangani
async function signedReport(id) {
  const record = await records.get(id);
  const check = record && await qc.getCheck(id);
  return check?.signedAt ? { record, check } : null;
}
router.get('/share/:link/report', shared((_req, res) => res.sendFile(QC_PAGE, { cacheControl: false })));
router.get('/share/:link/report.json', shared(async (_req, res, { id }) => {
  const report = await signedReport(id);
  if (!report) return res.status(404).json({ error: 'No signed report yet.' });
  const { record, check: { history, ...check } } = report; // sejarah buka/tandatangan untuk dalaman sahaja
  const fields = ['model', 'serial', 'wo', 'customer', 'so', 'date'];
  res.json({
    company: (await qc.getSettings()).company,
    record: Object.fromEntries(fields.map((k) => [k, record[k]])),
    check,
    photos: (await listPhotos(id)).filter((p) => isPhoto(p.name)).map((p) => p.name),
  });
}));
router.get('/share/:link/evidence/:name', shared(async (req, res, { id }) => {
  const { name } = req.params;
  const report = await signedReport(id);
  if (!report || !Object.values(report.check.photos).flat().includes(name)) return res.sendStatus(404);
  res.sendFile(path.join(qc.photoDir(id), name), { cacheControl: false });
}));
router.get('/share/:link/zip', shared(async (req, res, { id, meta }) => {
  const photos = await listPhotos(id);
  if (!photos.length) return res.status(404).json({ error: 'No files.' });
  const names = zipNames(photos, meta.name);
  await sendZip(res, `${labelOf(meta, req.query.tz)}.zip`, photos.map((p, i) => ({ id, name: p.name, zipName: names[i] })), req.query.tz, false);
}));
router.get('/share/:link/files/:name', shared((req, res, { id, meta }) => sendMedia(req, res, id, meta, req.params.name, false)));

router.use('/api', auth.open);
router.use('/api', auth.requireUser, logActivity, auth.router);

// ---------- Log aktiviti: ditulis selepas permintaan berjaya ----------
const ACTIONS = [ // [method, laluan selepas /api, perbuatan]
  ['POST', /^\/sessions\/?$/i, 'Created session'],
  ['PATCH', /^\/sessions\/(\w+)\/?$/i, 'Renamed session'],
  ['DELETE', /^\/sessions\/(\w+)\/?$/i, 'Deleted session'],
  ['POST', /^\/sessions\/(\w+)\/photos\/?$/i, 'Uploaded photo'],
  ['POST', /^\/sessions\/(\w+)\/videos\/[^/]+\/finish\/?$/i, 'Uploaded video or file'],
  ['POST', /^\/sessions\/(\w+)\/photos\/delete\/?$/i, 'Deleted files'],
  ['POST', /^\/sessions\/(\w+)\/done\/?$/i, 'Marked session Done'],
  ['POST', /^\/sessions\/(\w+)\/share\/?$/i, 'Opened share link'],
  ['DELETE', /^\/sessions\/(\w+)\/share\/?$/i, 'Stopped sharing'],
  ['GET', /^\/sessions\/(\w+)\/zip\/?$/i, 'Downloaded files'],
  ['GET', /^\/sessions\/(\w+)\/photos\/[^/]+$/i, 'Downloaded one file', (req) => req.query.download === '1'],
  ['GET', /^\/zip\/?$/i, 'Downloaded all sessions'],
  ['GET', /^\/records\.xlsx$/i, 'Exported Excel'],
  ['PATCH', /^\/records\/(\w+)\/?$/i, 'Edited check record', (req) => Object.keys(req.body?.set || {}).length > 0],
  ['DELETE', /^\/records\/(\w+)\/?$/i, 'Deleted check record'],
  ['PUT', /^\/records\/(\w+)\/check\/?$/i, (req) => ({ sign: 'Signed checklist', reopen: 'Reopened checklist' })[req.body?.action] || 'Edited checklist'],
  ['PUT', /^\/settings\/?$/i, 'Changed settings'],
];
function logActivity(req, res, next) {
  const { method, path: route, user } = req;
  const found = ACTIONS.find(([m, re, , only]) => m === method && re.test(route) && (!only || only(req)));
  if (found) {
    const action = typeof found[2] === 'function' ? found[2](req) : found[2];
    const id = found[1].exec(route)[1];
    res.on('finish', async () => {
      if (res.statusCode >= 400) return;
      try {
        const target = id || res.locals.target || '';
        const record = target && await records.get(target);
        const title = req.meta?.name || (record && [record.model, record.customer, record.so && `SO ${record.so}`].filter(Boolean).join(' ')) || '';
        const name = action === 'Renamed session' ? String(req.body?.name ?? '').slice(0, 80) : title;
        const count = action === 'Deleted files' ? (Array.isArray(req.body?.names) ? req.body.names.length : 1) : 1;
        users.log(user, action, target, name, count);
      } catch (e) { console.error('activity error', e); }
    });
  }
  next();
}

router.get('/api/sessions', async (req, res, next) => {
  try {
    noStore(res);
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const sessions = [];
    const mine = visibleTo(req.user);
    for (const id of await fsp.readdir(DATA_DIR)) {
      if (!ID_RE.test(id) || !mine.has(id)) continue;
      const m = await readMeta(id);
      if (!m) continue;
      const ph = await listPhotos(id).catch(() => []);
      // dua gambar pertama (kamera dulu, kemudian lampiran gambar) untuk senarai
      const covers = [...ph.filter((p) => isPhoto(p.name)), ...ph.filter((p) => isFile(p.name) && IMAGE_EXT[path.extname(p.original || '').toLowerCase()])]
        .slice(0, 2).map((p) => p.name);
      sessions.push({ id, covers, name: m.name || '', created: m.created, done: m.done, downloadedAt: m.downloadedAt || 0, expiresAt: expiresAt(m), count: ph.length, videos: ph.filter((p) => isVideo(p.name)).length, files: ph.filter((p) => isFile(p.name)).length, size: ph.reduce((a, p) => a + p.size, 0), ...mine.label(id) });
    }
    sessions.sort((a, b) => b.created - a.created);
    res.json({ sessions, storage: await storageInfo([], req.user) });
  } catch (e) { next(e); }
});

router.post('/api/sessions', async (req, res, next) => {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    // session yang dibuat tanpa line: telefon pilih id sendiri dan hantar bila line ada semula
    const own = ID_RE.test(req.body?.id) ? req.body.id : '';
    // id yang dah jadi milik orang lain tak boleh diguna
    const holder = own ? users.owner(own) : null;
    if (holder !== null && holder !== req.user.id && !canSee(req.user, own)) return res.status(403).json({ error: 'This session belongs to another user.' });
    if (own && await readMeta(own)) return canSee(req.user, own) ? res.json({ id: own }) : res.status(403).json({ error: 'This session belongs to another user.' });
    if ((await fsp.readdir(DATA_DIR)).filter((n) => ID_RE.test(n)).length >= MAX_SESSIONS) return res.status(429).json({ error: 'Too many active sessions, try again later.' });
    const id = own || crypto.randomBytes(16).toString('hex');
    await fsp.mkdir(dirOf(id), { recursive: true });
    const made = Number(req.body?.created); // masa sebenar dibuat, kalau dalam 7 hari lepas
    const created = own && made <= Date.now() && made > Date.now() - 7 * 86400000 ? made : Date.now();
    await writeMeta(id, { created, done: false });
    users.claim(id, req.user.id);
    res.locals.target = id;
    res.json({ id });
  } catch (e) { next(e); }
});

// tz = Date#getTimezoneOffset() dari browser; null kalau tak dihantar atau tak sah
const tzOf = (v) => (/^-?\d{1,3}$/.test(v) && Math.abs(v) <= 900 ? Number(v) : null);
// masa tempatan pengguna sebagai komponen UTC (server guna UTC)
const localDate = (ms, tz) => new Date(ms - (tzOf(tz) ?? 0) * 60000);

// Nama ikut masa tempatan pengguna
const stamp = (ms, tz) => localDate(ms, tz).toISOString().slice(0, 16).replace('T', '_').replace(':', '-');

// ---------- Rekod semakan ----------
const records = recordStore(path.join(DATA_DIR, 'records'));
const qc = qcStore(path.join(DATA_DIR, 'records'), records);
// rekod, checklist dan gambar bukti: pemilik atau master admin sahaja
router.use('/api/records/:id', (req, res, next) => (canSee(req.user, req.params.id) ? next() : res.status(404).json({ error: 'not found' })));
router.use('/api', qc.router);
const clock = (ms, tz) => localDate(ms, tz).toISOString().slice(11, 16);
// Checked by untuk rekod baru = akaun pemilik session; master admin bukan checker, jadi dibiar kosong
const checkerFor = (id) => {
  const owner = users.byId(users.owner(id));
  return owner && owner.role !== 'admin' ? owner.username : '';
};
// rekod baru: tarikh dan CALL TIME ikut bila session dibuat; model, customer dan S/O ikut tajuk session
const recordBase = (id, meta, tz) => ({ date: localDate(meta.created, tz).toISOString().slice(0, 10), received: clock(meta.created, tz), checker: checkerFor(id), ...titleParts(meta.titleName || meta.name) });
// isi masa mula / siap (dan ruang lain dalam extra); kegagalan rekod tak boleh halang upload
async function noteTime(req, key, create, extra = {}) {
  const tz = tzOf(req.query.tz);
  if (tz === null) return;
  const base = create ? recordBase(req.params.id, req.meta, tz) : null;
  await records.update(req.params.id, { base, fill: { [key]: clock(Date.now(), tz), ...extra } })
    .catch((e) => console.error('record error', e));
}

// tajuk berubah: model, customer dan S/O dalam rekod ikut sama, kecuali yang sudah diubah sendiri
async function noteTitle(id, meta, oldName, tz) {
  const before = titleParts(oldName), now = titleParts(meta.name);
  const record = await records.get(id);
  const set = Object.fromEntries(Object.entries(now).filter(([k, v]) => {
    const current = record?.[k] || '';
    return current !== v && (!current || current === before[k]);
  }));
  const base = tzOf(tz) === null ? null : recordBase(id, meta, tz);
  if (record || base) await records.update(id, { base, set });
}

const recordsFor = async (user) => { const mine = visibleTo(user); return (await records.list()).filter((r) => mine.has(r.id)).map((r) => ({ ...r, ...mine.label(r.id) })); };

router.get('/api/records', async (req, res, next) => {
  try {
    noStore(res);
    const sessions = new Set(await fsp.readdir(DATA_DIR).catch(() => []));
    res.json({ records: (await recordsFor(req.user)).map((r) => ({ ...r, hasSession: sessions.has(r.id) })) });
  } catch (e) { next(e); }
});

// Dashboard dan export ada dua paparan: 'mine' = rekod akaun sendiri, 'all' = rekod semua orang.
// Semua orang boleh lihat dan muat turun 'all'; ubah dan padam kekal untuk rekod sendiri sahaja.
const ownRecords = async (user) => { const owners = users.owners(); return (await records.list()).filter((r) => owners.get(r.id) === user.id); };

router.get('/api/dashboard', async (req, res, next) => {
  try {
    noStore(res);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month) ? req.query.month : '';
    const admin = req.user.role === 'admin';
    const scope = ['mine', 'all'].includes(req.query.scope) ? req.query.scope : admin ? 'all' : 'mine';
    let list = scope === 'mine' ? await ownRecords(req.user) : await records.list(), people;
    // master admin boleh pilih satu pengguna dalam paparan "all"
    if (admin && scope === 'all') {
      people = users.list().map((u) => ({ id: u.id, name: u.fullname }));
      const one = Number(req.query.user), owners = users.owners();
      if (one) list = list.filter((r) => owners.get(r.id) === one);
    }
    res.json({ ...(await summary(list, qc.getCheck, { year: String(req.query.year || ''), month })), scope, people });
  } catch (e) { next(e); }
});

router.get('/api/records.xlsx', async (req, res, next) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : '';
    const { scope } = req.query;
    let sheets, name = `Summary Checklist ${month || 'all'}`;
    if (scope === 'all') {
      // semua orang: satu sheet setiap bulan, kemudian DASHBOARD untuk apa yang ada dalam fail
      const list = (await records.list()).filter((r) => !month || r.date.startsWith(month));
      sheets = [...monthSheets(list, month, ALL_COLUMNS), ...dashboardSheets(list)];
      name += ' - everyone';
    } else {
      // tanpa scope (page lama): apa yang pengguna itu nampak
      sheets = monthSheets(await (scope === 'mine' ? ownRecords : recordsFor)(req.user), month);
    }
    if (!sheets.length) return res.status(404).json({ error: 'No records.' });
    noStore(res);
    res.attachment(`${name}.xlsx`);
    writeXlsx(res, sheets);
  } catch (e) { next(e); }
});

router.patch('/api/records/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id)) return res.sendStatus(404);
    const meta = await readMeta(id); // session dah dipadam: rekod lama masih boleh diubah
    const tz = tzOf(req.body?.tz);
    const record = await records.update(id, { set: req.body?.set, fill: req.body?.fill, base: meta ? recordBase(id, meta, tz) : null });
    if (!record) return res.status(404).json({ error: 'not found' });
    res.json({ record });
  } catch (e) { next(e); }
});

router.delete('/api/records/:id', async (req, res, next) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.sendStatus(404);
    const deleted = await records.remove(req.params.id);
    await qc.removeCheck(req.params.id); // checklist dan gambar bukti sekali
    res.json({ deleted });
  } catch (e) { next(e); }
});

// masa diambil, tersimpan dalam nama fail (gambar: masa upload; video: masa rakaman)
const takenAt = (name) => parseInt(name.slice(0, 12), 16);

// Gambar yang belum ada masa diambil (EXIF) ditulis dulu sebelum dimuat turun
async function stampPhoto(id, name, tz) {
  if (tzOf(tz) === null || !isPhoto(name)) return;
  const file = path.join(dirOf(id), name);
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const old = await fsp.readFile(file);
    const out = addTakenTime(old, takenAt(name), tzOf(tz));
    if (out === old) return;
    await fsp.writeFile(tmp, out);
    const taken = new Date(takenAt(name));
    await fsp.utimes(tmp, taken, taken);
    await fsp.rename(tmp, file);
  } catch (e) { // jangan halang muat turun
    if (e.code !== 'ENOENT') console.error('stamp error', e);
    await fsp.rm(tmp, { force: true }).catch(() => {});
  }
}

// Nama session jadi nama folder/fail (buang aksara yang Windows tak terima); kalau tiada nama, guna tarikh dan masa
const safeName = (s) => String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
const labelOf = (meta, tz) => safeName(meta.name) || `session-${stamp(meta.created, tz)}`;

// Hantar ZIP; fail ditanda "dah dimuat turun" hanya bila ZIP habis dihantar
async function sendZip(res, filename, entries, tz, count = true) { // entries: [{ id, name, zipName }]
  for (const e of entries) await stampPhoto(e.id, e.name, tz); // satu-satu, jimat RAM
  noStore(res);
  res.attachment(filename);
  const zip = archiver('zip', { store: true }); // JPEG dan video dah termampat
  zip.on('error', () => res.destroy());
  zip.pipe(res);
  // ZIP simpan masa tempatan tanpa zon, jadi hantar masa tempatan pengguna
  for (const e of entries) zip.file(path.join(dirOf(e.id), e.name), { name: e.zipName, date: localDate(takenAt(e.name), tz) });
  res.on('finish', async () => {
    if (!count || res.req.method !== 'GET') return; // link kongsi / HEAD: tak dikira muat turun
    // hanya muat turun oleh pemilik dikira: master admin ambil salinan tak mula kiraan 48 jam
    for (const id of new Set(entries.map((e) => e.id).filter((id) => users.owner(id) === res.req.user.id))) await settle(id, entries.filter((e) => e.id === id).map((e) => e.name));
  });
  zip.finalize();
}

// nombor S/O dalam nama session, cth. "... SO 217313" atau "S/O NO: 217313"
const soOf = (name) => /\bS\/?O\s*(?:NO\.?)?\s*[:#-]?\s*(\d{4,8})\b/i.exec(name || '')?.[1];

// tajuk "MODEL CUSTOMER SO 123456" dipecahkan; yang tinggal selepas model dan S/O = customer
function titleParts(name) {
  let rest = String(name || '');
  const so = soOf(rest) || '';
  rest = rest.replace(/\bS\/?O\s*(?:NO\.?)?\s*[:#-]?\s*\d{4,8}\b/i, ' ');
  const model = /^\s*([A-Z]{2,}(?:\d{3,5}|-\d{2})(?:-[A-Z0-9]+)*)(?=\s|$)/i.exec(rest);
  if (model) rest = rest.slice(model[0].length);
  const customer = rest.replace(/\s+/g, ' ').replace(/^[\s,|\u00b7\u2013\/-]+|[\s,|\u00b7\u2013\/-]+$/g, '');
  return { model: model?.[1] || '', customer, so };
}

// nama asal lampiran: buang laluan folder dan aksara yang Windows tak terima, had panjang tapi kekalkan sambungan
function fileName(raw) {
  const s = safeName(String(raw || '').split(/[\\/]/).pop()).replace(/^\.+/, '');
  const ext = path.extname(s).slice(0, 12);
  return (s.length > 120 ? s.slice(0, 120 - ext.length) + ext : s) || 'file';
}

// nama dalam ZIP (nombor gambar dan video berasingan):
// ada S/O: SO217313-001.jpg, SO217313-video-001.mp4; tiada: photo-001.jpg, video-001.mp4
// lampiran kekal nama asal; nama sama diberi nombor: "invois (2).pdf"
function zipNames(items, sessionName) {
  const so = soOf(sessionName);
  let photo = 0, video = 0;
  const used = new Set();
  return items.map(({ name, original }) => {
    if (isFile(name)) {
      const base = fileName(original), ext = path.extname(base);
      let out = base;
      for (let i = 2; used.has(out.toLowerCase()); i++) out = `${base.slice(0, base.length - ext.length)} (${i})${ext}`;
      used.add(out.toLowerCase());
      return out;
    }
    const n = String(isVideo(name) ? ++video : ++photo).padStart(3, '0');
    if (isVideo(name)) return `${so ? `SO${so}-` : ''}video-${n}${path.extname(name)}`;
    return `${so ? `SO${so}` : 'photo'}-${n}.jpg`;
  });
}

// muat turun semua session dalam satu ZIP, satu folder setiap session
router.get('/api/zip', async (req, res, next) => {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const sessions = [];
    for (const id of await fsp.readdir(DATA_DIR)) {
      if (!ID_RE.test(id) || !canSee(req.user, id)) continue;
      const m = await readMeta(id);
      if (!m || m.downloadedAt) continue; // yang dah dimuat turun tak diambil lagi
      const photos = await listPhotos(id).catch(() => []);
      if (photos.length) sessions.push({ id, created: m.created, name: m.name, photos });
    }
    if (!sessions.length) return res.status(404).json({ error: 'No files.' });
    sessions.sort((a, b) => a.created - b.created);

    const used = new Set(); // elak dua session (nama/minit sama) bercampur dalam satu folder
    const entries = sessions.flatMap((s) => {
      const base = labelOf(s, req.query.tz);
      let folder = base;
      for (let n = 2; used.has(folder.toLowerCase()); n++) folder = `${base}_${n}`;
      used.add(folder.toLowerCase());
      const names = zipNames(s.photos, s.name);
      return s.photos.map((p, i) => ({ id: s.id, name: p.name, zipName: `${folder}/${names[i]}` }));
    });
    await sendZip(res, `all-sessions-${stamp(Date.now(), req.query.tz)}.zip`, entries, req.query.tz);
  } catch (e) { next(e); }
});

// semua route bawah perlukan session yang sah
router.use('/api/sessions/:id', async (req, res, next) => {
  if (!ID_RE.test(req.params.id) || !canSee(req.user, req.params.id)) return res.status(404).json({ error: 'not found' });
  const meta = await readMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: 'not found' });
  req.meta = meta;
  next();
});

async function storageInfo(photos, user) {
  // semua orang nampak jumlah semua, dipecah ikut pemilik; hanya master admin dapat nama pemilik
  const owners = users.owners(), names = user.role === 'admin' ? users.names() : null;
  const used = new Map();
  for (const id of await fsp.readdir(DATA_DIR)) {
    if (!ID_RE.test(id)) continue;
    const size = (await listPhotos(id).catch(() => [])).reduce((a, p) => a + p.size, 0);
    const owner = owners.get(id) || 0;
    if (size) used.set(owner, (used.get(owner) || 0) + size);
  }
  const parts = [...used].sort((a, b) => a[0] - b[0])
    .map(([owner, size]) => ({ color: owner, size, ...(names && { name: names.get(owner) || '(deleted user)' }) }));
  const app = parts.reduce((a, p) => a + p.size, 0);
  const s = await fsp.statfs(DATA_DIR);
  return {
    session: photos.reduce((a, p) => a + p.size, 0), // saiz gambar session ini
    app, // semua gambar semua session, semua pengguna
    parts,
    diskTotal: s.blocks * s.bsize,
    diskUsed: (s.blocks - s.bfree) * s.bsize,
    diskFree: s.bavail * s.bsize,
  };
}

router.get('/api/sessions/:id', async (req, res, next) => {
  try {
    noStore(res);
    const photos = await listPhotos(req.params.id);
    const record = await records.get(req.params.id).catch((e) => { console.error('record error', e); return null; });
    res.json({ name: req.meta.name || '', done: req.meta.done, created: req.meta.created, downloadedAt: req.meta.downloadedAt || 0, expiresAt: expiresAt(req.meta), photos, record, storage: await storageInfo(photos, req.user), ...visibleTo(req.user).label(req.params.id) });
  } catch (e) { next(e); }
});

// tukar nama session (kosong = guna nama asal, iaitu tarikh dan masa)
router.patch('/api/sessions/:id', async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    let oldName;
    const meta = await updateMeta(req.params.id, (m) => {
      oldName = m.titleName || m.name;
      // titleName = tajuk terakhir yang bukan kosong, supaya padam dan taip semula pun rekod masih ikut
      if (name) m.name = m.titleName = name; else delete m.name;
    });
    if (!meta) return res.status(404).json({ error: 'not found' });
    if (name) await noteTitle(req.params.id, meta, oldName, req.body?.tz).catch((e) => console.error('record error', e));
    res.json({ name });
  } catch (e) { next(e); }
});

router.post('/api/sessions/:id/photos', express.raw({ type: 'image/jpeg', limit: MAX_BYTES }), async (req, res, next) => {
  try {
    const { id } = req.params;
    const b = req.body;
    if (!Buffer.isBuffer(b) || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return res.status(400).json({ error: 'Not a JPEG.' });
    const taken = Number(req.query.taken); // masa disnap; gambar yang diupload lewat kekalkan masa asal
    const name = nameOf(plausible(taken) ? taken : Date.now(), crypto.randomBytes(2).toString('hex'), 'jpg');
    const tz = tzOf(req.query.tz);
    await fsp.writeFile(path.join(dirOf(id), name), tz === null ? b : addTakenTime(b, takenAt(name), tz));
    await settle(id);
    await noteTime(req, 'start', true, { pic: '1' }); // gambar pertama = mula semak, lajur PIC ditanda
    res.json({ name });
  } catch (e) { next(e); }
});

// gambar kecil dibuat oleh telefon dan dihantar selepas gambar asal
router.post('/api/sessions/:id/photos/:name/thumb', express.raw({ type: 'image/jpeg', limit: MAX_THUMB_BYTES }), async (req, res, next) => {
  try {
    const { id, name } = req.params;
    const file = path.join(dirOf(id), name);
    if (!NAME_RE.test(name) || isVideo(name) || (await sizeOf(file)) === null) return res.sendStatus(404);
    const b = req.body;
    if (!Buffer.isBuffer(b) || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return res.status(400).json({ error: 'Not a JPEG.' });
    await fsp.writeFile(thumbOf(file), b);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- Upload video dan lampiran, dipotong-potong ----------
// lampiran guna route sama dengan ext=att&filename=<nama asal>
// 1. POST /videos        -> nama fail
// 2. PUT /videos/:name   -> potongan ditambah ke hujung <nama>.part (offset mesti sama dengan saiz semasa)
// 3. POST /videos/:name/finish
const diskFree = async () => { const s = await fsp.statfs(DATA_DIR); return s.bavail * s.bsize; };
const sizeOf = (file) => fsp.stat(file).then((s) => s.size, () => null);
const nameOf = (ms, suffix, ext) => ms.toString(16).padStart(12, '0') + suffix + '.' + ext;
const plausible = (ms) => Number.isInteger(ms) && ms > Date.UTC(2005, 0, 1) && ms < Date.now() + 86400000;
const looksLikeVideo = (b) => b.length >= 12 && (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(b.toString('latin1', 4, 8))
  || b.readUInt32BE(0) === 0x1a45dfa3); // WebM
const chunkedName = (name) => NAME_RE.test(name) && !isPhoto(name);
const writing = new Set(); // elak dua potongan ditulis serentak ke fail sama

router.post('/api/sessions/:id/videos', async (req, res, next) => {
  try {
    const { id } = req.params;
    const ext = String(req.query.ext || '').toLowerCase();
    const size = Number(req.query.size);
    const attachment = ext === 'att';
    if (!attachment && !VIDEO_EXT.has(ext)) return res.status(400).json({ error: 'Unsupported video type (mp4, mov, m4v, webm, 3gp).' });
    if (!Number.isInteger(size) || size <= 0) return res.status(400).json({ error: 'Empty file.' });
    if (size > MAX_VIDEO_BYTES) return res.status(413).json({ error: `File is too large (maximum ${Math.round(MAX_VIDEO_BYTES / 1048576)} MB).` });
    if ((await diskFree()) - size < DISK_RESERVE) return res.status(507).json({ error: 'Not enough space on the server. Download or delete old files first.' });
    const taken = Number(req.query.taken); // File.lastModified
    // lampiran disusun ikut masa upload; video ikut masa rakaman
    const name = nameOf(!attachment && plausible(taken) ? taken : Date.now(), crypto.randomBytes(2).toString('hex'), ext);
    await fsp.writeFile(path.join(dirOf(id), `${name}.part`), '', { flag: 'wx' });
    if (attachment) await fsp.writeFile(labelFile(path.join(dirOf(id), name)), fileName(req.query.filename));
    await settle(id);
    res.json({ name });
  } catch (e) { next(e); }
});

router.put('/api/sessions/:id/videos/:name', express.raw({ type: 'application/octet-stream', limit: CHUNK_BYTES }), async (req, res, next) => {
  const { id, name } = req.params;
  if (!chunkedName(name)) return res.sendStatus(404);
  const part = path.join(dirOf(id), `${name}.part`);
  try {
    const b = req.body;
    if (!Buffer.isBuffer(b) || !b.length) return res.status(400).json({ error: 'Empty chunk.' });
    const have = await sizeOf(part);
    if (have === null) return res.status(404).json({ error: 'The upload expired, please try again.' });
    // offset tak sama (cth. jawapan sebelum ini hilang): beritahu page sambung dari mana
    if (writing.has(part) || Number(req.query.offset) !== have) return res.status(409).json({ offset: have });
    writing.add(part);
    try {
      if (have === 0 && isVideo(name) && !looksLikeVideo(b)) {
        await fsp.rm(part, { force: true });
        return res.status(400).json({ error: 'This file is not a video.' });
      }
      if (have + b.length > MAX_VIDEO_BYTES) return res.status(413).json({ error: 'File is too large.' });
      if ((await diskFree()) - b.length < DISK_RESERVE) return res.status(507).json({ error: 'Not enough space on the server.' });
      try { await fsp.appendFile(part, b); } catch (e) { await fsp.truncate(part, have).catch(() => {}); throw e; }
      res.json({ offset: have + b.length });
    } finally { writing.delete(part); }
  } catch (e) { next(e); }
});

router.post('/api/sessions/:id/videos/:name/finish', async (req, res, next) => {
  try {
    const { id, name } = req.params;
    if (!chunkedName(name)) return res.sendStatus(404);
    const part = path.join(dirOf(id), `${name}.part`);
    const want = Number(req.query.size);
    const have = await sizeOf(part);
    const suffix = name.slice(12, 16), ext = path.extname(name).slice(1);
    if (have === null) { // mungkin finish diulang selepas jawapan hilang
      const done = (await listPhotos(id)).find((p) => p.name.slice(12) === name.slice(12) && p.size === want);
      return done ? res.json({ name: done.name }) : res.status(404).json({ error: 'Upload not found.' });
    }
    if (have !== want) return res.status(409).json({ offset: have });
    // masa rakaman dalam video lebih tepat daripada masa fail
    const recorded = isVideo(name) ? await videoTakenAt(part) : null;
    const final = plausible(recorded) ? nameOf(recorded, suffix, ext) : name;
    const taken = new Date(takenAt(final));
    await fsp.utimes(part, taken, taken);
    await fsp.rename(part, path.join(dirOf(id), final));
    await settle(id);
    res.json({ name: final });
  } catch (e) { next(e); }
});

// batal upload
router.delete('/api/sessions/:id/videos/:name', async (req, res, next) => {
  try {
    const { id, name } = req.params;
    if (!chunkedName(name)) return res.sendStatus(404);
    await fsp.rm(path.join(dirOf(id), `${name}.part`), { force: true });
    if ((await sizeOf(path.join(dirOf(id), name))) === null) await fsp.rm(labelFile(path.join(dirOf(id), name)), { force: true });
    await settle(id);
    await removeIfEmptyAndDone(id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/api/sessions/:id/done', async (req, res, next) => {
  try {
    await updateMeta(req.params.id, (m) => { m.done = true; });
    await noteTime(req, 'finish', false);
    await removeIfEmptyAndDone(req.params.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// padam gambar terpilih
router.post('/api/sessions/:id/photos/delete', async (req, res, next) => {
  try {
    const { id } = req.params;
    const names = (Array.isArray(req.body?.names) ? req.body.names : []).filter((n) => NAME_RE.test(n));
    await Promise.all(names.map((n) => removeMedia(id, n)));
    await settle(id);
    await removeIfEmptyAndDone(id);
    res.json({ deleted: names.length });
  } catch (e) { next(e); }
});

// padam session beserta semua gambar
router.post('/api/sessions/:id/share', async (req, res, next) => {
  try {
    const { id } = req.params;
    const meta = await updateMeta(id, (m) => { m.share ||= crypto.randomBytes(24).toString('base64url'); });
    if (!meta) return res.status(404).json({ error: 'not found' });
    res.json({ link: `${id}.${meta.share}`, expiresAt: expiresAt(meta) });
  } catch (e) { next(e); }
});
// link lama terus mati; perkongsian seterusnya dapat link baru
router.delete('/api/sessions/:id/share', async (req, res, next) => {
  try { await updateMeta(req.params.id, (m) => { delete m.share; }); res.json({ ok: true }); } catch (e) { next(e); }
});

router.delete('/api/sessions/:id', async (req, res, next) => {
  try { await fsp.rm(dirOf(req.params.id), { recursive: true, force: true }); res.json({ ok: true }); } catch (e) { next(e); }
});

router.get('/api/sessions/:id/zip', async (req, res, next) => {
  try {
    const { id } = req.params;
    let photos = await listPhotos(id);
    if (req.query.names) { // muat turun gambar yang dipilih sahaja
      const want = new Set(String(req.query.names).split(',').filter((n) => NAME_RE.test(n)));
      photos = photos.filter((p) => want.has(p.name));
    }
    if (!photos.length) return res.status(404).json({ error: 'No files.' });
    const names = zipNames(photos, req.meta.name);
    await sendZip(res, `${labelOf(req.meta, req.query.tz)}.zip`,
      photos.map((p, i) => ({ id, name: p.name, zipName: names[i] })), req.query.tz);
  } catch (e) { next(e); }
});

router.get('/api/sessions/:id/photos/:name', (req, res, next) => sendMedia(req, res, req.params.id, req.meta, req.params.name, users.owner(req.params.id) === req.user.id).catch(next));

// hantar satu fail: gambar kecil, paparan, atau muat turun (?download=1); count = dikira sebagai muat turun owner
async function sendMedia(req, res, id, meta, name, count) {
  if (!NAME_RE.test(name)) return res.sendStatus(404);
  const file = path.join(dirOf(id), name);
  noStore(res);
  res.set('X-Content-Type-Options', 'nosniff');
  // gambar kecil boleh disimpan oleh browser; kalau tiada (gambar lama), hantar gambar asal
  if (req.query.thumb === '1' && !isVideo(name) && (await sizeOf(thumbOf(file))) !== null) {
    res.set('Cache-Control', 'private, max-age=86400').type('jpg');
    return res.sendFile(thumbOf(file), (e) => { if (e && !res.headersSent) res.sendStatus(404); });
  }
  const original = isFile(name) ? fileName(await originalOf(id, name)) : '';
  if (req.query.download !== '1') {
    if (/\.(mov|m4v)$/.test(name)) res.type('video/mp4'); // supaya Chrome boleh mainkan
    if (original) {
      const image = IMAGE_EXT[path.extname(original).toLowerCase()];
      if (image) res.type(image); else res.attachment(original);
    }
    return res.sendFile(file, (e) => { if (e && !res.headersSent) res.sendStatus(404); });
  }
  await stampPhoto(id, name, req.query.tz);
  // acceptRanges: false — muat turun separuh (Range) tak boleh dikira siap
  const so = soOf(meta.name);
  res.download(file, original || `${so ? `SO${so}` : isVideo(name) ? 'video' : 'photo'}-${name}`, { acceptRanges: false }, async (err) => {
    if (err && !res.headersSent) return res.sendStatus(404); // fail tiada: jangan biar permintaan tergantung
    if (err || !count || req.method !== 'GET') return; // jangan kira kalau gagal / terputus / HEAD / link kongsi
    await settle(id, [name]);
  });
}

router.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'File is too large.' });
  console.error('filetransfer error', err);
  res.status(500).json({ error: 'Server error.' });
});

module.exports = router;
