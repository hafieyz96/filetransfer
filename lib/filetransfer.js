const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const archiver = require('archiver');
const { addTakenTime } = require('./exif');
const { videoTakenAt } = require('./videotime');
const { recordStore, monthSheets } = require('./records');
const { writeXlsx } = require('./xlsx');
const { qcStore } = require('./qc');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data', 'filetransfer');
const MAX_BYTES = 8 * 1024 * 1024; // per gambar
const MAX_PHOTOS = 100; // gambar + video per session
const MAX_VIDEO_BYTES = Number(process.env.MAX_VIDEO_MB || 500) * 1024 * 1024; // per video
const CHUNK_BYTES = 6 * 1024 * 1024; // had satu potongan (page hantar 5MB; Cloudflare hadkan ~100MB per request)
const DISK_RESERVE = Number(process.env.DISK_RESERVE_MB || 500) * 1024 * 1024; // ruang disk yang mesti tinggal
const PART_TTL_MS = 6 * 3600 * 1000; // upload video yang terbengkalai
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 100);
const TTL_MS = Number(process.env.SESSION_TTL_HOURS || 168) * 3600 * 1000;

const ID_RE = /^[a-f0-9]{32}$/;
const NAME_RE = /^[a-f0-9]{16}\.(jpg|mp4|mov|m4v|webm|3gp)$/;
const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'webm', '3gp']);
const isVideo = (name) => !name.endsWith('.jpg');
const PAGE = path.join(__dirname, '..', 'public', 'filetransfer.html');
const QC_PAGE = path.join(__dirname, '..', 'public', 'qc.html');

const dirOf = (id) => path.join(DATA_DIR, id);
const metaOf = (id) => path.join(dirOf(id), 'meta.json');

async function readMeta(id) {
  try { return JSON.parse(await fsp.readFile(metaOf(id), 'utf8')); } catch { return null; }
}
const writeMeta = (id, m) => fsp.writeFile(metaOf(id), JSON.stringify(m));

// gambar kecil untuk galeri, disimpan sebelah gambar asal (nama fail tak dikira sebagai gambar)
const thumbOf = (file) => `${file}.thumb`;
const MAX_THUMB_BYTES = 300 * 1024;
const removeMedia = (id, name) => {
  const file = path.join(dirOf(id), name);
  return Promise.all([file, thumbOf(file)].map((f) => fsp.rm(f, { force: true })));
};

// gambar dan video
async function listPhotos(id) {
  const names = (await fsp.readdir(dirOf(id))).filter((n) => NAME_RE.test(n)).sort();
  return Promise.all(names.map(async (name) => ({ name, size: (await fsp.stat(path.join(dirOf(id), name))).size })));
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
      if (!m || Date.now() - m.created > TTL_MS) { await fsp.rm(dirOf(id), { recursive: true, force: true }); continue; }
      for (const n of await fsp.readdir(dirOf(id))) {
        if (!n.endsWith('.part')) continue;
        const file = path.join(dirOf(id), n);
        if (Date.now() - (await fsp.stat(file)).mtimeMs > PART_TTL_MS) {
          await fsp.rm(file, { force: true });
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

router.get(['/', '/records', '/s/:id'], (_req, res) => { noStore(res); res.sendFile(PAGE); });
// checklist, report dan settings
router.get(['/check/:id', '/report/:id', '/settings'], (_req, res) => { noStore(res); res.sendFile(QC_PAGE); });

// Fail OCR (PaddleOCR) untuk dimuat turun oleh telefon. Bacaan berlaku dalam telefon, bukan di server.
router.use('/ocr', express.static(path.join(__dirname, '..', 'public', 'ocr'), { maxAge: '30d', index: false }));

// ---------- Auth: kod akses (ACCESS_PIN), cookie tandatangan ----------
const PIN = process.env.ACCESS_PIN || '';
const TOKEN = PIN ? crypto.createHmac('sha256', PIN).update('filetransfer-v1').digest('hex') : '';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
let fails = [];

function authed(req) {
  const c = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith('ft_auth='));
  if (!c || !TOKEN) return false;
  const a = Buffer.from(c.slice(8)), b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const cookie = (req, val, age) =>
  `ft_auth=${val}; Path=/filetransfer; Max-Age=${age}; HttpOnly; SameSite=Lax${req.get('x-forwarded-proto') === 'https' ? '; Secure' : ''}`;

router.post('/api/login', (req, res) => {
  if (!TOKEN) return res.json({ ok: true }); // tiada kod akses: terbuka
  const now = Date.now();
  fails = fails.filter((t) => now - t < 10 * 60 * 1000);
  if (fails.length >= 8) return res.status(429).json({ error: 'Too many attempts.' });
  if (!crypto.timingSafeEqual(sha(req.body?.pin ?? ''), sha(PIN))) { fails.push(now); return res.status(401).json({ error: 'Wrong code.' }); }
  res.set('Set-Cookie', cookie(req, TOKEN, 30 * 24 * 3600)).json({ ok: true });
});
router.post('/api/logout', (req, res) => res.set('Set-Cookie', cookie(req, '', 0)).json({ ok: true }));

router.use('/api', (req, res, next) => {
  if (!TOKEN) return next(); // ACCESS_PIN tak diset: sesiapa dengan URL boleh akses
  if (!authed(req)) return res.status(401).json({ error: 'Please sign in.' });
  next();
});

router.get('/api/sessions', async (_req, res, next) => {
  try {
    noStore(res);
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const sessions = [];
    for (const id of await fsp.readdir(DATA_DIR)) {
      if (!ID_RE.test(id)) continue;
      const m = await readMeta(id);
      if (!m) continue;
      const ph = await listPhotos(id).catch(() => []);
      sessions.push({ id, name: m.name || '', created: m.created, done: m.done, count: ph.length, videos: ph.filter((p) => isVideo(p.name)).length, size: ph.reduce((a, p) => a + p.size, 0) });
    }
    sessions.sort((a, b) => b.created - a.created);
    res.json({ sessions, storage: await storageInfo([]) });
  } catch (e) { next(e); }
});

router.post('/api/sessions', async (_req, res, next) => {
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    if ((await fsp.readdir(DATA_DIR)).filter((n) => ID_RE.test(n)).length >= MAX_SESSIONS) return res.status(429).json({ error: 'Too many active sessions, try again later.' });
    const id = crypto.randomBytes(16).toString('hex');
    await fsp.mkdir(dirOf(id));
    await writeMeta(id, { created: Date.now(), done: false });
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
router.use('/api', qc.router);
const clock = (ms, tz) => localDate(ms, tz).toISOString().slice(11, 16);
// tarikh dan masa terima ikut bila session dibuat
const recordBase = (meta, tz) => ({ date: localDate(meta.created, tz).toISOString().slice(0, 10), received: clock(meta.created, tz) });
// isi masa mula / siap; kegagalan rekod tak boleh halang upload
async function noteTime(req, key, create) {
  const tz = tzOf(req.query.tz);
  if (tz === null) return;
  const base = create ? recordBase(req.meta, tz) : null;
  await records.update(req.params.id, { base, fill: { [key]: clock(Date.now(), tz) } })
    .catch((e) => console.error('record error', e));
}

router.get('/api/records', async (_req, res, next) => {
  try {
    noStore(res);
    const sessions = new Set(await fsp.readdir(DATA_DIR).catch(() => []));
    res.json({ records: (await records.list()).map((r) => ({ ...r, hasSession: sessions.has(r.id) })) });
  } catch (e) { next(e); }
});

router.get('/api/records.xlsx', async (req, res, next) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : '';
    const sheets = monthSheets(await records.list(), month);
    if (!sheets.length) return res.status(404).json({ error: 'No records.' });
    noStore(res);
    res.attachment(`Summary Checklist ${month || 'all'}.xlsx`);
    writeXlsx(res, sheets);
  } catch (e) { next(e); }
});

router.patch('/api/records/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id)) return res.sendStatus(404);
    const meta = await readMeta(id); // session dah dipadam: rekod lama masih boleh diubah
    const tz = tzOf(req.body?.tz);
    const record = await records.update(id, { set: req.body?.set, fill: req.body?.fill, base: meta ? recordBase(meta, tz) : null });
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
  if (tzOf(tz) === null || isVideo(name)) return;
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

// Hantar ZIP; gambar dalam ZIP dipadam hanya bila ZIP habis dihantar
async function sendZip(res, filename, entries, tz) { // entries: [{ id, name, zipName }]
  for (const e of entries) await stampPhoto(e.id, e.name, tz); // satu-satu, jimat RAM
  noStore(res);
  res.attachment(filename);
  const zip = archiver('zip', { store: true }); // JPEG dan video dah termampat
  zip.on('error', () => res.destroy());
  zip.pipe(res);
  // ZIP simpan masa tempatan tanpa zon, jadi hantar masa tempatan pengguna
  for (const e of entries) zip.file(path.join(dirOf(e.id), e.name), { name: e.zipName, date: localDate(takenAt(e.name), tz) });
  res.on('finish', async () => {
    try {
      await Promise.all(entries.map((e) => removeMedia(e.id, e.name)));
      for (const id of new Set(entries.map((e) => e.id))) await removeIfEmptyAndDone(id);
    } catch (e) { console.error('zip cleanup error', e); }
  });
  zip.finalize();
}

// nombor S/O dalam nama session, cth. "... SO 217313" atau "S/O NO: 217313"
const soOf = (name) => /\bS\/?O\s*(?:NO\.?)?\s*[:#-]?\s*(\d{4,8})\b/i.exec(name || '')?.[1];

// nama dalam ZIP (nombor gambar dan video berasingan):
// ada S/O: SO217313-001.jpg, SO217313-video-001.mp4; tiada: photo-001.jpg, video-001.mp4
function zipNames(items, sessionName) {
  const so = soOf(sessionName);
  let photo = 0, video = 0;
  return items.map(({ name }) => {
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
      if (!ID_RE.test(id)) continue;
      const m = await readMeta(id);
      if (!m) continue;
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
  if (!ID_RE.test(req.params.id)) return res.status(404).json({ error: 'not found' });
  const meta = await readMeta(req.params.id);
  if (!meta) return res.status(404).json({ error: 'not found' });
  req.meta = meta;
  next();
});

async function storageInfo(photos) {
  let app = 0;
  for (const id of await fsp.readdir(DATA_DIR)) {
    if (!ID_RE.test(id)) continue;
    app += (await listPhotos(id).catch(() => [])).reduce((a, p) => a + p.size, 0);
  }
  const s = await fsp.statfs(DATA_DIR);
  return {
    session: photos.reduce((a, p) => a + p.size, 0), // saiz gambar session ini
    app, // semua gambar semua session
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
    res.json({ name: req.meta.name || '', done: req.meta.done, created: req.meta.created, max: MAX_PHOTOS, photos, record, storage: await storageInfo(photos) });
  } catch (e) { next(e); }
});

// tukar nama session (kosong = guna nama asal, iaitu tarikh dan masa)
router.patch('/api/sessions/:id', async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const meta = { ...(await readMeta(req.params.id)) };
    if (name) meta.name = name; else delete meta.name;
    await writeMeta(req.params.id, meta);
    res.json({ name });
  } catch (e) { next(e); }
});

router.post('/api/sessions/:id/photos', express.raw({ type: 'image/jpeg', limit: MAX_BYTES }), async (req, res, next) => {
  try {
    const { id } = req.params;
    const b = req.body;
    if (!Buffer.isBuffer(b) || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return res.status(400).json({ error: 'Not a JPEG.' });
    if ((await listPhotos(id)).length >= MAX_PHOTOS) return res.status(413).json({ error: `Maximum ${MAX_PHOTOS} photos/videos.` });
    const name = Date.now().toString(16).padStart(12, '0') + crypto.randomBytes(2).toString('hex') + '.jpg';
    const tz = tzOf(req.query.tz);
    await fsp.writeFile(path.join(dirOf(id), name), tz === null ? b : addTakenTime(b, takenAt(name), tz));
    await noteTime(req, 'start', true); // gambar pertama = mula semak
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

// ---------- Upload video, dipotong-potong ----------
// 1. POST /videos        -> nama fail
// 2. PUT /videos/:name   -> potongan ditambah ke hujung <nama>.part (offset mesti sama dengan saiz semasa)
// 3. POST /videos/:name/finish
const diskFree = async () => { const s = await fsp.statfs(DATA_DIR); return s.bavail * s.bsize; };
const sizeOf = (file) => fsp.stat(file).then((s) => s.size, () => null);
const nameOf = (ms, suffix, ext) => ms.toString(16).padStart(12, '0') + suffix + '.' + ext;
const plausible = (ms) => Number.isInteger(ms) && ms > Date.UTC(2005, 0, 1) && ms < Date.now() + 86400000;
const looksLikeVideo = (b) => b.length >= 12 && (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(b.toString('latin1', 4, 8))
  || b.readUInt32BE(0) === 0x1a45dfa3); // WebM
const videoName = (name) => NAME_RE.test(name) && isVideo(name);
const writing = new Set(); // elak dua potongan ditulis serentak ke fail sama

router.post('/api/sessions/:id/videos', async (req, res, next) => {
  try {
    const { id } = req.params;
    const ext = String(req.query.ext || '').toLowerCase();
    const size = Number(req.query.size);
    if (!VIDEO_EXT.has(ext)) return res.status(400).json({ error: 'Unsupported video type (mp4, mov, m4v, webm, 3gp).' });
    if (!Number.isInteger(size) || size <= 0) return res.status(400).json({ error: 'Empty file.' });
    if (size > MAX_VIDEO_BYTES) return res.status(413).json({ error: `Video is too large (maximum ${Math.round(MAX_VIDEO_BYTES / 1048576)} MB).` });
    const files = await fsp.readdir(dirOf(id));
    if (files.filter((n) => NAME_RE.test(n) || n.endsWith('.part')).length >= MAX_PHOTOS) return res.status(413).json({ error: `Maximum ${MAX_PHOTOS} photos/videos.` });
    if ((await diskFree()) - size < DISK_RESERVE) return res.status(507).json({ error: 'Not enough space on the server. Download or delete old files first.' });
    const taken = Number(req.query.taken); // File.lastModified
    const name = nameOf(plausible(taken) ? taken : Date.now(), crypto.randomBytes(2).toString('hex'), ext);
    await fsp.writeFile(path.join(dirOf(id), `${name}.part`), '', { flag: 'wx' });
    res.json({ name });
  } catch (e) { next(e); }
});

router.put('/api/sessions/:id/videos/:name', express.raw({ type: 'application/octet-stream', limit: CHUNK_BYTES }), async (req, res, next) => {
  const { id, name } = req.params;
  if (!videoName(name)) return res.sendStatus(404);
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
      if (have === 0 && !looksLikeVideo(b)) {
        await fsp.rm(part, { force: true });
        return res.status(400).json({ error: 'This file is not a video.' });
      }
      if (have + b.length > MAX_VIDEO_BYTES) return res.status(413).json({ error: 'Video is too large.' });
      if ((await diskFree()) - b.length < DISK_RESERVE) return res.status(507).json({ error: 'Not enough space on the server.' });
      try { await fsp.appendFile(part, b); } catch (e) { await fsp.truncate(part, have).catch(() => {}); throw e; }
      res.json({ offset: have + b.length });
    } finally { writing.delete(part); }
  } catch (e) { next(e); }
});

router.post('/api/sessions/:id/videos/:name/finish', async (req, res, next) => {
  try {
    const { id, name } = req.params;
    if (!videoName(name)) return res.sendStatus(404);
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
    const recorded = await videoTakenAt(part);
    const final = plausible(recorded) ? nameOf(recorded, suffix, ext) : name;
    const taken = new Date(takenAt(final));
    await fsp.utimes(part, taken, taken);
    await fsp.rename(part, path.join(dirOf(id), final));
    res.json({ name: final });
  } catch (e) { next(e); }
});

// batal upload
router.delete('/api/sessions/:id/videos/:name', async (req, res, next) => {
  try {
    const { id, name } = req.params;
    if (!videoName(name)) return res.sendStatus(404);
    await fsp.rm(path.join(dirOf(id), `${name}.part`), { force: true });
    await removeIfEmptyAndDone(id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/api/sessions/:id/done', async (req, res, next) => {
  try {
    await writeMeta(req.params.id, { ...req.meta, done: true });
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
    await removeIfEmptyAndDone(id);
    res.json({ deleted: names.length });
  } catch (e) { next(e); }
});

// padam session beserta semua gambar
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

router.get('/api/sessions/:id/photos/:name', async (req, res) => {
  const { id, name } = req.params;
  if (!NAME_RE.test(name)) return res.sendStatus(404);
  const file = path.join(dirOf(id), name);
  noStore(res);
  // gambar kecil boleh disimpan oleh browser; kalau tiada (gambar lama), hantar gambar asal
  if (req.query.thumb === '1' && !isVideo(name) && (await sizeOf(thumbOf(file))) !== null) {
    res.set('Cache-Control', 'private, max-age=86400').type('jpg');
    return res.sendFile(thumbOf(file), (e) => { if (e && !res.headersSent) res.sendStatus(404); });
  }
  if (req.query.download !== '1') {
    if (/\.(mov|m4v)$/.test(name)) res.type('video/mp4'); // supaya Chrome boleh mainkan
    return res.sendFile(file, (e) => { if (e && !res.headersSent) res.sendStatus(404); });
  }
  await stampPhoto(id, name, req.query.tz);
  // acceptRanges: false — muat turun separuh (Range) tak boleh dikira siap lalu memadam fail
  const so = soOf(req.meta.name);
  res.download(file, `${so ? `SO${so}` : isVideo(name) ? 'video' : 'photo'}-${name}`, { acceptRanges: false }, async (err) => {
    if (err || req.method !== 'GET') return; // jangan padam kalau gagal / terputus / HEAD
    await removeMedia(id, name);
    await removeIfEmptyAndDone(id).catch(() => {});
  });
});

router.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'File is too large.' });
  console.error('filetransfer error', err);
  res.status(500).json({ error: 'Server error.' });
});

module.exports = router;
