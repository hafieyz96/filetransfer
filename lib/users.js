// Akaun, log masuk, pemilik session/rekod dan log aktiviti. SQLite terbina dalam Node (tiada pakej tambahan).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');

const scrypt = promisify(crypto.scrypt);
const LOGIN_MS = 30 * 24 * 3600 * 1000;
const MERGE_MS = 10 * 60 * 1000; // perbuatan sama berturut-turut dikira dalam satu baris
const KEEP_ACTIVITY = 20000;
const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;

// kata laluan tak disimpan: hanya hash scrypt bersama salt rawak
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `scrypt:${salt.toString('base64')}:${(await scrypt(password, salt, 64)).toString('base64')}`;
}
async function checkPassword(password, stored) {
  const [, salt, hash] = stored.split(':');
  const want = Buffer.from(hash, 'base64');
  return crypto.timingSafeEqual(await scrypt(password, Buffer.from(salt, 'base64'), want.length), want);
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const cleanName = (v) => String(v ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const badUsername = (v) => (USERNAME_RE.test(v) ? '' : 'Username: 3 to 32 letters, numbers, dot, dash or underscore.');
const badPassword = (v) => (typeof v === 'string' && v.length >= 8 && v.length <= 200 ? '' : 'Password needs at least 8 characters.');
const badFullname = (v) => (v ? '' : 'Enter the full name.');

function userStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'app.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      fullname TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
      password TEXT NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS logins (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS owners (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL, user_id INTEGER NOT NULL, username TEXT NOT NULL,
      action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL, count INTEGER NOT NULL
    );
  `);
  const q = (sql) => db.prepare(sql);
  const PUBLIC = 'id, username, fullname, role, created';

  const store = {
    hasUsers: () => !!q('SELECT 1 FROM users LIMIT 1').get(),
    byName: (username) => q('SELECT * FROM users WHERE username = ?').get(username),
    byId: (id) => q('SELECT * FROM users WHERE id = ?').get(id),
    list: () => q(`SELECT ${PUBLIC} FROM users ORDER BY role, fullname COLLATE NOCASE`).all(),
    names: () => new Map(q('SELECT id, fullname FROM users').all().map((u) => [u.id, u.fullname])),
    add: ({ username, fullname, role, password }) => Number(q('INSERT INTO users (username, fullname, role, password, created) VALUES (?, ?, ?, ?, ?)')
      .run(username, fullname, role, password, Date.now()).lastInsertRowid),
    save: (u) => q('UPDATE users SET username = ?, fullname = ?, password = ? WHERE id = ?').run(u.username, u.fullname, u.password, u.id),
    remove: (id) => { q('DELETE FROM logins WHERE user_id = ?').run(id); q('DELETE FROM users WHERE id = ?').run(id); },

    startLogin(userId) {
      const token = crypto.randomBytes(32).toString('base64url');
      q('DELETE FROM logins WHERE expires < ?').run(Date.now());
      q('INSERT INTO logins (token, user_id, expires) VALUES (?, ?, ?)').run(sha(token), userId, Date.now() + LOGIN_MS);
      return token;
    },
    userOf: (token) => (token && q(`SELECT u.id, u.username, u.fullname, u.role FROM logins l JOIN users u ON u.id = l.user_id WHERE l.token = ? AND l.expires > ?`)
      .get(sha(token), Date.now())) || null,
    endLogin: (token) => q('DELETE FROM logins WHERE token = ?').run(sha(token)),
    endLogins: (userId, keep = '') => q('DELETE FROM logins WHERE user_id = ? AND token <> ?').run(userId, sha(keep)),

    owner: (id) => q('SELECT user_id FROM owners WHERE id = ?').get(id)?.user_id ?? null,
    owners: () => new Map(q('SELECT id, user_id FROM owners').all().map((r) => [r.id, r.user_id])),
    claim: (id, userId) => q('INSERT OR IGNORE INTO owners (id, user_id) VALUES (?, ?)').run(id, userId),

    log(user, action, target = '', detail = '', count = 1) {
      const last = q('SELECT id, at, action, target FROM activity WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(user.id);
      if (last && last.action === action && last.target === target && Date.now() - last.at < MERGE_MS) {
        q('UPDATE activity SET at = ?, detail = ?, count = count + ? WHERE id = ?').run(Date.now(), detail, count, last.id);
        return;
      }
      const { lastInsertRowid } = q('INSERT INTO activity (at, user_id, username, action, target, detail, count) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(Date.now(), user.id, user.username, action, target, detail, count);
      q('DELETE FROM activity WHERE id <= ?').run(Number(lastInsertRowid) - KEEP_ACTIVITY);
    },
    activity: (userId, before, limit) => q(`SELECT a.id, a.at, a.user_id AS userId, a.username, u.fullname, a.action, a.target, a.detail, a.count
      FROM activity a LEFT JOIN users u ON u.id = a.user_id
      WHERE (? = 0 OR a.user_id = ?) AND (? = 0 OR a.id < ?) ORDER BY a.id DESC LIMIT ?`).all(userId, userId, before, before, limit),
    lastActive: () => new Map(q('SELECT user_id, MAX(at) AS at FROM activity GROUP BY user_id').all().map((r) => [r.user_id, r.at])),
    // jalankan beberapa ubahan sekali: semua jadi atau tiada langsung
    all(fn) {
      db.exec('BEGIN');
      try { const out = fn(); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  return store;
}

// setupCode: access code lama (ACCESS_PIN), diperlukan sekali sahaja untuk buat akaun pertama
// sessionIds / recordIds: data yang sedia ada, diserahkan kepada pengguna pertama
function accounts(store, { setupCode, sessionIds, recordIds }) {
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const tokenOf = (req) => (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith('ft_session='))?.slice(11) || '';
  const setCookie = (req, res, val, age) => res.append('Set-Cookie',
    `ft_session=${val}; Path=/filetransfer; Max-Age=${age}; HttpOnly; SameSite=Lax${req.get('x-forwarded-proto') === 'https' ? '; Secure' : ''}`);
  const signIn = (req, res, user) => setCookie(req, res, store.startLogin(user.id), LOGIN_MS / 1000);
  const publicUser = ({ id, username, fullname, role }) => ({ id, username, fullname, role });
  const signInNeeded = (res) => res.status(401).json({ error: 'Please sign in.', setup: !store.hasUsers(), needCode: !!setupCode });

  // had cubaan: 8 kali salah setiap nama dalam 10 minit, 100 untuk semua
  let fails = [];
  const blocked = (key) => {
    fails = fails.filter((f) => Date.now() - f.at < 10 * 60 * 1000);
    return fails.length >= 100 || fails.filter((f) => f.key === key).length >= 8;
  };
  const failed = (key) => fails.push({ key, at: Date.now() });
  const tooMany = (res) => res.status(429).json({ error: 'Too many attempts, please wait a few minutes.' });
  // hash contoh: nama yang tak wujud ambil masa sama macam kata laluan salah
  const dummy = hashPassword(crypto.randomBytes(16).toString('hex'));

  // ---------- Tanpa log masuk ----------
  const open = express.Router();
  open.get('/me', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const user = store.userOf(tokenOf(req));
    if (!user) return signInNeeded(res);
    res.json({ user: publicUser(user) });
  });
  open.post('/login', safe(async (req, res) => {
    const username = String(req.body?.username ?? '').trim().slice(0, 32);
    const password = String(req.body?.password ?? '').slice(0, 200);
    const key = username.toLowerCase();
    if (blocked(key)) return tooMany(res);
    failed(key); // dikira dahulu supaya cubaan serentak tak terlepas; dibuang semula bila betul
    const user = store.byName(username);
    const ok = await checkPassword(password, user ? user.password : await dummy);
    if (!user || !ok) return res.status(401).json({ error: 'Wrong username or password.' });
    fails = fails.filter((f) => f.key !== key);
    signIn(req, res, user);
    store.log(user, 'Signed in');
    res.json({ user: publicUser(user) });
  }));
  open.post('/logout', (req, res) => {
    const user = store.userOf(tokenOf(req));
    if (user) { store.log(user, 'Signed out'); store.endLogin(tokenOf(req)); }
    setCookie(req, res, '', 0);
    res.json({ ok: true });
  });
  // sekali sahaja, selagi tiada akaun: buat master admin dan pengguna pertama
  open.post('/setup', safe(async (req, res) => {
    const done = () => res.status(409).json({ error: 'Accounts already exist. Please sign in.' });
    if (store.hasUsers()) return done();
    if (setupCode) {
      if (blocked('setup')) return tooMany(res);
      if (sha(req.body?.code ?? '') !== sha(setupCode)) { failed('setup'); return res.status(401).json({ error: 'Wrong access code.' }); }
    }
    const people = [['admin', req.body?.admin], ['user', req.body?.user]].map(([role, p]) => ({
      role, username: String(p?.username ?? '').trim(), password: p?.password,
      fullname: role === 'admin' ? 'Master Admin' : cleanName(p?.fullname),
    }));
    for (const p of people) {
      const why = badUsername(p.username) || badFullname(p.fullname) || badPassword(p.password);
      if (why) return res.status(400).json({ error: `${p.role === 'admin' ? 'Master admin' : 'First user'}: ${why}` });
    }
    if (people[0].username.toLowerCase() === people[1].username.toLowerCase()) return res.status(400).json({ error: 'The two usernames must be different.' });
    for (const p of people) p.password = await hashPassword(p.password);
    const ids = new Set([...await sessionIds(), ...await recordIds()]);
    if (store.hasUsers()) return done(); // permintaan lain dah siap dulu
    const [admin] = store.all(() => {
      const made = people.map((p) => store.add(p));
      for (const id of ids) store.claim(id, made[1]);
      return made;
    });
    signIn(req, res, { id: admin });
    store.log(store.byId(admin), 'Set up the accounts');
    res.json({ ok: true, moved: ids.size });
  }));

  // ---------- Perlu log masuk ----------
  const requireUser = (req, res, next) => {
    req.user = store.userOf(tokenOf(req));
    if (!req.user) return signInNeeded(res);
    next();
  };
  const router = express.Router();
  router.post('/password', safe(async (req, res) => {
    const me = store.byId(req.user.id);
    const key = me.username.toLowerCase();
    const why = badPassword(req.body?.password);
    if (why) return res.status(400).json({ error: why });
    if (blocked(key)) return tooMany(res);
    if (!await checkPassword(String(req.body?.current ?? '').slice(0, 200), me.password)) { failed(key); return res.status(403).json({ error: 'Current password is wrong.' }); }
    store.save({ ...me, password: await hashPassword(req.body.password) });
    store.endLogins(me.id, tokenOf(req)); // peranti lain kena log masuk semula
    store.log(me, 'Changed own password');
    res.json({ ok: true });
  }));

  // ---------- Master admin sahaja ----------
  const admin = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Master admin only.' }));
  router.get('/users', admin, safe(async (_req, res) => {
    const owners = store.owners(), last = store.lastActive();
    const count = (ids) => ids.reduce((m, id) => m.set(owners.get(id), (m.get(owners.get(id)) || 0) + 1), new Map());
    const sessions = count(await sessionIds()), records = count(await recordIds());
    res.set('Cache-Control', 'private, no-store').json({
      users: store.list().map((u) => ({ ...u, sessions: sessions.get(u.id) || 0, records: records.get(u.id) || 0, lastActive: last.get(u.id) || 0 })),
    });
  }));
  router.post('/users', admin, safe(async (req, res) => {
    const username = String(req.body?.username ?? '').trim(), fullname = cleanName(req.body?.fullname), password = req.body?.password;
    const why = badUsername(username) || badFullname(fullname) || badPassword(password);
    if (why) return res.status(400).json({ error: why });
    const hashed = await hashPassword(password);
    if (store.byName(username)) return res.status(409).json({ error: 'That username is already used.' });
    const id = store.add({ username, fullname, role: 'user', password: hashed });
    store.log(req.user, 'Added user', '', username);
    res.json({ id });
  }));
  router.patch('/users/:id', admin, safe(async (req, res) => {
    const old = store.byId(Number(req.params.id));
    if (!old) return res.status(404).json({ error: 'not found' });
    const next = { ...old };
    if (req.body?.username !== undefined) next.username = String(req.body.username).trim();
    if (req.body?.fullname !== undefined) next.fullname = cleanName(req.body.fullname);
    const password = req.body?.password || '';
    const why = badUsername(next.username) || badFullname(next.fullname) || (password && badPassword(password));
    if (why) return res.status(400).json({ error: why });
    if (password) next.password = await hashPassword(password);
    const other = store.byName(next.username);
    if (other && other.id !== old.id) return res.status(409).json({ error: 'That username is already used.' });
    store.save(next);
    if (password) store.endLogins(old.id, old.id === req.user.id ? tokenOf(req) : '');
    store.log(req.user, password ? 'Edited user and reset password' : 'Edited user', '', next.username);
    res.json({ ok: true });
  }));
  // data pengguna yang dipadam kekal; master admin masih nampak
  router.delete('/users/:id', admin, (req, res) => {
    const user = store.byId(Number(req.params.id));
    if (!user) return res.status(404).json({ error: 'not found' });
    if (user.role === 'admin') return res.status(400).json({ error: "The master admin can't be deleted." });
    store.remove(user.id);
    store.log(req.user, 'Deleted user', '', user.username);
    res.json({ ok: true });
  });
  router.get('/activity', admin, (req, res) => {
    const num = (v) => (/^\d{1,12}$/.test(v) ? Number(v) : 0);
    res.set('Cache-Control', 'private, no-store').json({ activity: store.activity(num(req.query.user), num(req.query.before), 100) });
  });

  return { open, requireUser, router };
}

module.exports = { userStore, accounts };
