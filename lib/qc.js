// Setting, checklist digital (P/F/NA) dan gambar bukti. Disimpan di folder rekod, berasingan daripada session.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');

const ID_RE = /^[a-f0-9]{32}$/;
const PHOTO_RE = /^[a-f0-9]{16}\.jpg$/;
const KEY_RE = /^\d{1,3}\|[^|]{1,60}$/; // "nombor item|serial"
const STATUSES = ['OK', 'REJECT', 'ON HOLD'];
const MAX_PHOTO_BYTES = 1536 * 1024;
const MAX_EVIDENCE = 60; // gambar bukti setiap rekod

// template permulaan yang umum; template ikut model ditambah di page Settings
const DEFAULTS = {
  company: '', checkers: [], departments: ['A', 'B', 'C', 'D'],
  templates: [{
    id: 'general', name: 'General', models: '', form: '',
    text: ['# Basic Features', 'Nuts & Screws (e.g. Tighten)', 'Welding (e.g. Joints Strong)', 'Measurement', '# Appearance', 'Epoxy (e.g. Scratches)'].join('\n'),
  }],
};

const str = (v, max) => String(v ?? '').replace(/[\x00-\x09\x0b-\x1f\x7f]+/g, ' ').trim().slice(0, max);
const line = (v, max) => str(v, max).replace(/\s+/g, ' ');
const list = (v, max, each) => (Array.isArray(v) ? v.slice(0, max).map(each) : []);
const unique = (a) => [...new Set(a.filter(Boolean))];

const cleanSettings = (s) => ({
  company: line(s?.company, 120),
  checkers: unique(list(s?.checkers, 100, (v) => line(v, 40))),
  departments: unique(list(s?.departments, 50, (v) => line(v, 40))),
  templates: list(s?.templates, 200, (t) => ({
    id: /^[a-z0-9-]{1,40}$/.test(t?.id) ? t.id : crypto.randomBytes(8).toString('hex'),
    name: line(t?.name, 80) || 'Untitled',
    models: line(t?.models, 300),
    form: line(t?.form, 60),
    text: str(t?.text, 4000),
  })),
});

// peta "item|serial" -> nilai; kunci atau nilai yang tak sah dibuang
const map = (v, each) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {})
  .filter(([k]) => KEY_RE.test(k)).slice(0, 3000)
  .map(([k, x]) => [k, each(x)]).filter(([, x]) => x && x.length));

const cleanCheck = (c) => ({
  templateId: line(c?.templateId, 40),
  templateName: line(c?.templateName, 80),
  form: line(c?.form, 60),
  items: list(c?.items, 100, (i) => ({ section: line(i?.section, 80), text: line(i?.text, 200) })),
  units: unique(list(c?.units, 50, (u) => line(u, 60).replace(/\|/g, ' '))),
  marks: map(c?.marks, (m) => (['P', 'F', 'NA'].includes(m) ? m : '')),
  notes: map(c?.notes, (n) => line(n, 300)),
  photos: map(c?.photos, (p) => list(p, 6, String).filter((n) => PHOTO_RE.test(n))),
  assembled: line(c?.assembled, 10),
  status: STATUSES.includes(c?.status) ? c.status : '',
  comment: str(c?.comment, 1000),
  signature: /^data:image\/png;base64,[A-Za-z0-9+/=]{1,200000}$/.test(c?.signature) ? c.signature : '',
  signedBy: line(c?.signedBy, 60),
});

// apa yang masih kurang sebelum checklist boleh ditandatangani ('' = lengkap)
function missing(c) {
  if (!c.items.length || !c.units.length) return 'Choose a checklist and at least one unit.';
  for (let i = 0; i < c.items.length; i++) {
    for (const unit of c.units) {
      const key = `${i}|${unit}`;
      if (!c.marks[key]) return `Item ${i + 1} is not ticked for ${unit}.`;
      if (c.marks[key] === 'F' && !c.notes[key]) return `Item ${i + 1} (${unit}) failed: write the reason.`;
      if (c.marks[key] === 'F' && !c.photos[key]) return `Item ${i + 1} (${unit}) failed: add a photo.`;
    }
  }
  if (!c.status) return 'Choose OK, REJECT or ON HOLD.';
  if (!c.signedBy) return 'Enter the name of the person signing.';
  if (!c.signature) return 'Sign in the signature box.';
  return '';
}

function qcStore(dir, records) {
  const settingsFile = path.join(dir, 'settings.json');
  const checkFile = (id) => path.join(dir, 'checks', `${id}.json`);
  const photoDir = (id) => path.join(dir, 'evidence', id);

  async function readJson(file, fallback) {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } // fail rosak jangan ditimpa
  }
  async function writeJson(file, value) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(value));
    await fsp.rename(tmp, file);
  }

  const getSettings = async () => readJson(settingsFile, DEFAULTS);
  const getCheck = (id) => readJson(checkFile(id), null);
  const removeCheck = (id) => Promise.all([fsp.rm(checkFile(id), { force: true }), fsp.rm(photoDir(id), { recursive: true, force: true })]);

  const router = express.Router();
  const noStore = (res) => res.set('Cache-Control', 'private, no-store');
  const safe = (fn) => (req, res, next) => fn(req, res, next).catch(next);

  router.get('/settings', safe(async (_req, res) => { noStore(res); res.json(await getSettings()); }));
  router.put('/settings', safe(async (req, res) => {
    const s = cleanSettings(req.body);
    await writeJson(settingsFile, s);
    res.json(s);
  }));

  // semua route di bawah perlukan rekod yang wujud
  const needRecord = safe(async (req, res, next) => {
    const record = ID_RE.test(req.params.id) ? await records.get(req.params.id) : null;
    if (!record) return res.status(404).json({ error: 'No record yet.' });
    req.record = record;
    next();
  });

  router.get('/records/:id', needRecord, safe(async (req, res) => {
    noStore(res);
    res.json({ record: req.record, check: await getCheck(req.params.id) });
  }));

  // ubahan beratur, supaya simpan serentak tak tindih tandatangan
  let queue = Promise.resolve();
  const inTurn = (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run; };

  // action: 'save' (draf), 'sign' (kunci), 'reopen' (buang tandatangan, boleh ubah semula)
  router.put('/records/:id/check', needRecord, safe(async (req, res) => {
    const { id } = req.params;
    const action = ['sign', 'reopen'].includes(req.body?.action) ? req.body.action : 'save';
    const out = await inTurn(async () => {
      const old = await getCheck(id);
      const history = old?.history || [];
      let check;
      if (action === 'reopen') {
        if (!old?.signedAt) return { check: old };
        check = { ...old, signature: '', signedAt: 0, history: [...history, { at: Date.now(), action: 'reopened', by: line(req.body?.by, 60) }] };
      } else {
        if (old?.signedAt) return { error: 'This checklist is signed. Reopen it to make changes.', code: 409 };
        check = { ...cleanCheck(req.body?.check), signedAt: 0, history };
        if (action === 'sign') {
          const why = missing(check);
          if (why) return { error: why, code: 400 };
          check.signedAt = Date.now();
          check.history = [...history, { at: check.signedAt, action: `signed ${check.status}`, by: check.signedBy }];
        }
      }
      await writeJson(checkFile(id), check);
      // status di senarai rekod hanya untuk checklist yang sudah ditandatangani
      // lajur CHECKLIST ditanda bila ditandatangani, dibuang bila dibuka semula; draf tak ubah
      await records.setStatus(id, check.signedAt ? check.status : '', { sign: '1', reopen: '' }[action]);
      return { check };
    });
    if (out.error) return res.status(out.code).json({ error: out.error });
    res.json({ check: out.check });
  }));

  router.post('/records/:id/evidence', needRecord, express.raw({ type: 'image/jpeg', limit: MAX_PHOTO_BYTES }), safe(async (req, res) => {
    const b = req.body;
    if (!Buffer.isBuffer(b) || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return res.status(400).json({ error: 'Not a JPEG.' });
    const dirPath = photoDir(req.params.id);
    await fsp.mkdir(dirPath, { recursive: true });
    if ((await fsp.readdir(dirPath)).length >= MAX_EVIDENCE) return res.status(413).json({ error: 'Too many photos on this record.' });
    const name = `${crypto.randomBytes(8).toString('hex')}.jpg`;
    await fsp.writeFile(path.join(dirPath, name), b);
    res.json({ name });
  }));

  router.get('/records/:id/evidence/:name', (req, res) => {
    const { id, name } = req.params;
    if (!ID_RE.test(id) || !PHOTO_RE.test(name)) return res.sendStatus(404);
    res.set('Cache-Control', 'private, max-age=86400').sendFile(path.join(photoDir(id), name), (e) => { if (e && !res.headersSent) res.sendStatus(404); });
  });

  return { router, removeCheck, getCheck, getSettings, photoDir };
}

module.exports = { qcStore, missing };
