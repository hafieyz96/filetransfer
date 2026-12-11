// Ringkasan untuk page Dashboard. Dikira daripada rekod dan checklist, yang kekal walaupun session dipadam.

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

// minit dari CALL TIME ke DONE; rekod hanya simpan jam, jadi yang melepasi tengah malam tak dikira
function turnaround(r) {
  if (!r.received || !r.finish) return null;
  const m = minutes(r.finish) - minutes(r.received);
  return m >= 0 ? m : null;
}

// 5 teratas daripada Map nama -> bilangan
const top = (counts) => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([name, count]) => ({ name, count }));
const add = (counts, name, n = 1) => name && counts.set(name, (counts.get(name) || 0) + n);

// month = 'YYYY-MM', atau '' untuk semua; getCheck(id) pulangkan checklist rekod itu
async function summary(records, getCheck, month) {
  const months = new Map(); // unit setiap bulan, untuk carta (tak ikut penapis)
  const customers = new Map(), models = new Map(), failed = new Map();
  const status = { OK: 0, REJECT: 0, 'ON HOLD': 0, '': 0 };
  let jobs = 0, units = 0, timed = 0, total = 0;

  for (const r of records) {
    const qty = Number(r.qty) || 1; // qty kosong dikira satu unit
    const key = r.date.slice(0, 7);
    add(months, key, qty);
    if (month && key !== month) continue;
    jobs++;
    units += qty;
    status[r.status || '']++;
    add(customers, r.customer, qty);
    add(models, r.model, qty);
    const t = turnaround(r);
    if (t !== null) { timed++; total += t; }
    // item gagal: hanya daripada checklist yang sudah ditandatangani
    const check = r.status ? await getCheck(r.id) : null;
    if (!check?.signedAt) continue;
    for (const [k, mark] of Object.entries(check.marks)) {
      if (mark === 'F') add(failed, check.items[Number(k.split('|')[0])]?.text);
    }
  }

  return {
    jobs,
    units,
    status: { ok: status.OK, reject: status.REJECT, hold: status['ON HOLD'], pending: status[''] },
    average: timed ? Math.round(total / timed) : null,
    timed,
    months: [...months].filter(([k]) => k).sort().map(([k, n]) => ({ month: k, units: n })),
    failed: top(failed),
    customers: top(customers),
    models: top(models),
  };
}

module.exports = { summary };
