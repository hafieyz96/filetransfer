// Ringkasan untuk page Dashboard dan sheet DASHBOARD dalam Excel. Dikira daripada rekod dan checklist,
// yang kekal walaupun session dipadam.

const MAX_CHECKERS = 7; // lebih daripada ini masuk "Others" (had warna carta)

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

// nama checker yang seragam; '' = masuk "Others" (tiada nama, atau kerja berdua macam LUQMAN/BASRIE)
function checkerOf(r) {
  const name = String(r.checker || '').replace(/\s+/g, ' ').trim().toUpperCase();
  return /[/&+,]/.test(name) ? '' : name;
}

const yearsOf = (records) => [...new Set(records.map((r) => r.date.slice(0, 4)).filter(Boolean))].sort().reverse();

// setiap bulan dalam satu tahun: total = bilangan rekod (cara Excel kira "items"), units = jumlah Qty
// counts ikut susunan checkers, dan yang terakhir ialah Others
function breakdown(records, year) {
  const list = records.filter((r) => r.date.startsWith(`${year}-`));
  const names = new Map();
  for (const r of list) add(names, checkerOf(r));
  const checkers = [...names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_CHECKERS).map(([n]) => n).sort();
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, '0')}`, counts: Array(checkers.length + 1).fill(0), total: 0, units: 0,
  }));
  for (const r of list) {
    const m = months[Number(r.date.slice(5, 7)) - 1];
    const at = checkers.indexOf(checkerOf(r));
    m.counts[at < 0 ? checkers.length : at]++;
    m.total++;
    m.units += Number(r.qty) || 1; // qty kosong dikira satu unit
  }
  return { checkers, months };
}

// month = 'YYYY-MM' atau '' untuk setahun; getCheck(id) pulangkan checklist rekod itu
async function summary(records, getCheck, { year, month }) {
  const years = yearsOf(records);
  const picked = month ? month.slice(0, 4) : years.includes(year) ? year : years[0] || String(new Date().getFullYear());
  const customers = new Map(), models = new Map(), failed = new Map();
  const status = { OK: 0, REJECT: 0, 'ON HOLD': 0, '': 0 };
  let jobs = 0, units = 0, timed = 0, total = 0;

  for (const r of records) {
    if (!r.date.startsWith(month || `${picked}-`)) continue;
    const qty = Number(r.qty) || 1;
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
    years,
    year: picked,
    month,
    ...breakdown(records, picked),
    jobs,
    units,
    status: { ok: status.OK, reject: status.REJECT, hold: status['ON HOLD'], pending: status[''] },
    average: timed ? Math.round(total / timed) : null,
    timed,
    failed: top(failed),
    customers: top(customers),
    models: top(models),
  };
}

module.exports = { summary, breakdown, yearsOf };
