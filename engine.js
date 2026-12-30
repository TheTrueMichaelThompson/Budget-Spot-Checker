/* Budget math, shared by the Budget Spot Checker and the kitchen dashboard.
   Pure functions, no page and no private data in here: everything comes in as
     S     the saved setup: accounts, income, bills, one-time costs, rideshare, goal
     days  the check book, one record per date:
           {in:[{id,src,amt}], out:[{id,bill,amt,note}], done:true|false, bal:{accountId:amount}}
   A day is "known" once anything is logged on it or it is marked done. A day that isn't
   known is treated as unknown, never as $0. */

export const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
export const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
export const addD = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const addM = (d, n) => { const y = d.getFullYear(), m = d.getMonth() + n, last = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(d.getDate(), last)); };
export const diff = (a, b) => Math.round((b - a) / 864e5);
export const dim = (y, m) => new Date(y, m + 1, 0).getDate();
const clamp01 = x => Math.max(0, Math.min(1, x));
const sum = a => a.reduce((t, x) => t + x, 0);

export const INT = { weekly: ['Weekly', 52], monthly: ['Monthly', 12], quarterly: ['Quarterly', 4], semiannual: ['Every 6 months', 2], annual: ['Yearly', 1] };
export const STEP = { quarterly: 3, semiannual: 6, annual: 12 };
export const PER = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };

/* ---------- take-home pay ---------- */
const FED = [[12400, .10], [50400, .12], [105700, .22], [201775, .24], [256225, .32], [640600, .35], [Infinity, .37]];
const NE = [[4130, .0246], [24760, .0351], [Infinity, .0455]];
const brk = (t, B) => { let tax = 0, lo = 0; for (const [hi, r] of B) { if (t > lo) tax += (Math.min(t, hi) - lo) * r; lo = hi; } return tax; };
export function taxes(g) {
  const fed = brk(Math.max(0, g - 16100), FED), ss = .062 * Math.min(g, 184500), med = .0145 * g + .009 * Math.max(0, g - 200000);
  const ne = Math.max(0, brk(Math.max(0, g - 8850), NE) - 176);
  return { g, fed, ss, med, ne, net: g - fed - ss - med - ne };
}
export function hourlyGross(S) { const r = num(S.income.rate), h = num(S.income.hours); return 52 * (r * h + (S.income.ot ? .5 * r * Math.max(0, h - 40) : 0)); }
/* hours typed into the hourly section can be rideshare hours: then they are driving income, checked against logged
   driving, with no tax taken out. Regular money that arrives anyway (interest) is entered beside them. */
export const rideHours = S => S.income.mode === 'hourly' && !!S.income.ride;
export function income(S) {
  const I = S.income, per = PER[I.freq]; let t = null, net;
  if (I.mode === 'net') { const a = num(I.net); net = I.netPer === 'year' ? a : I.netPer === 'week' ? a * 52 : a * per; }
  else { t = taxes(I.mode === 'salary' ? num(I.salary) : hourlyGross(S)); net = t.net; }
  return { t, net, check: net / per, per };
}

/* ---------- schedules ---------- */
/* is bill b due on day d? (whether or not it has an amount) */
export function dueOn(b, d) {
  if (b.int === 'weekly') return d.getDay() === +b.dow;
  if (b.int === 'monthly') return d.getDate() === Math.min(28, Math.max(1, +b.dom || 1));
  if (!b.next) return false;
  const a = D(b.next), m = (d.getFullYear() - a.getFullYear()) * 12 + d.getMonth() - a.getMonth();
  return m >= 0 && m % STEP[b.int] === 0 && d.getDate() === Math.min(a.getDate(), dim(d.getFullYear(), d.getMonth()));
}
export function payOn(d, I) {
  if (I.freq === 'semimonthly') return d.getDate() === 15 || d.getDate() === dim(d.getFullYear(), d.getMonth());
  if (!I.next) return false;
  const a = D(I.next), k = diff(a, d); if (k < 0) return false;
  if (I.freq === 'weekly') return k % 7 === 0;
  if (I.freq === 'biweekly') return k % 14 === 0;
  return d.getDate() === Math.min(a.getDate(), dim(d.getFullYear(), d.getMonth()));
}
export const planYear = b => num(b.amt) * INT[b.int][1];

/* ---------- check book ---------- */
export const ONCE = 'once'; /* a one-off purchase: counted at face value over a year, never multiplied up */
export const RS = { days: 5, dow: 2 }; /* rideshare defaults: days a week, payout Tuesday */
export const known = x => !!x && !!(x.done || (x.in || []).length || (x.out || []).length);

/* totals by date, so estimates for many dates are quick */
export function book(days) {
  const B = { known: new Set(), out: {}, rs: {}, checks: [], other: {}, once: {}, first: null, last: null };
  for (const d of Object.keys(days || {}).sort()) {
    const x = days[d]; if (!known(x)) continue;
    B.known.add(d); B.first ??= d; B.last = d;
    for (const o of x.out || []) { const a = num(o.amt); if (!a) continue;
      if (o.bill === ONCE || !o.bill) B.once[d] = (B.once[d] || 0) + a; else (B.out[o.bill] ??= {})[d] = (B.out[o.bill][d] || 0) + a; }
    for (const i of x.in || []) { const a = num(i.amt); if (!a) continue;
      if (i.src === 'rideshare') B.rs[d] = (B.rs[d] || 0) + a;
      else if (i.src === 'job') B.checks.push([d, a]);
      else if (i.src === 'other') B.other[d] = (B.other[d] || 0) + a; /* 'payout' only matters to the balance check */ }
  }
  return B;
}
/* sum of a {date: amount} map after `a` and up to `b` */
const within = (m, a, b) => { let t = 0; const A = iso(a), Z = iso(b); for (const d in m || {}) if (d > A && d <= Z) t += m[d]; return t; };
const knownIn = (B, a, b) => { let n = 0; for (let d = addD(a, 1); d <= b; d = addD(d, 1)) if (B.known.has(iso(d))) n++; return n; };

/* What one bill line really costs per year, as of date d.
   Fixed monthly bills: the last three due dates, each at what was logged for it, or the
   planned amount where nothing was. Always exactly three rents, never two or four.
   Everything else that recurs: spending over the last three months, with the plan standing
   in for days that weren't logged. The plan's say on those days fades out by 60 logged days
   (30 for a line that has no plan). */
export function lineYear(b, B, d) {
  const plan = planYear(b), log = B.out[b.id], start = addM(d, -3);
  if (!log) return plan && b.int === 'weekly' && B.first ? flexible(0) : plan;
  if (num(b.amt) && b.int === 'monthly') {
    return sum(dueBuckets(b, log, d).map(v => v ?? num(b.amt))) * 4;
  }
  if (num(b.amt) && STEP[b.int]) { const f = INT[b.int][1], got = within(log, addD(d, -Math.round(365 / f)), d); return got ? got * f : plan; }
  return flexible(within(log, start, d));
  function flexible(spent) {
    const n = diff(start, d), k = knownIn(B, start, d); if (!k) return plan;
    const w = clamp01(k / (num(b.amt) ? 60 : 30)), gap = (1 - w) * plan / 365 + w * spent / k;
    return (spent + (n - k) * gap) / n * 365;
  }
}

/* ---------- looking back: what really happened ----------
   Everything here comes from the check book alone. Planned amounts, planned driving days and typical
   earnings are never used, so changing the setup can't change the past. */

/* one line's real yearly pace as of d, or null if nothing had been logged on it by then */
function lineActual(b, B, d) {
  const all = B.out[b.id], z = iso(d), log = {}; let last = null;
  for (const k in all || {}) if (k <= z) { log[k] = all[k]; if (!last || k > last) last = k; }
  if (!last) return null;
  if (b.int === 'monthly' && num(b.amt)) {
    /* a fixed bill: its last three due dates. One that isn't logged yet repeats the last real payment;
       two in a row with nothing logged means it has stopped. */
    const q = dueBuckets(b, log, d), gone = q[0] == null && q[1] == null, fill = gone ? 0 : q.find(v => v != null);
    return sum(q.map(v => v ?? fill)) * 4;
  }
  if (num(b.amt) && STEP[b.int]) { const f = INT[b.int][1], n = Math.round(365 / f), got = within(log, addD(d, -n), d); return got ? got * f : diff(D(last), d) <= n * 1.25 ? log[last] * f : 0; }
  /* everything else: average per logged day over the last three months */
  const start = addM(d, -3), k = knownIn(B, start, d);
  return k ? within(log, start, d) / k * 365 : 0;
}
/* totals logged for a monthly bill's last three due dates, newest first; null where there were none */
function dueBuckets(b, log, d) {
  const dom = Math.min(28, Math.max(1, +b.dom || 1)), dues = [];
  let u = new Date(d.getFullYear(), d.getMonth(), dom); if (u > d) u = addM(u, -1);
  for (let k = 0; k < 3; k++) { dues.push([u, null]); u = addM(u, -1); }
  for (const p in log) { const pd = D(p); if (pd > d) continue;
    let best = null; for (const q of dues) { const g = Math.abs(diff(q[0], pd)); if (g <= 15 && (!best || g < Math.abs(diff(best[0], pd)))) best = q; }
    if (best) best[1] = (best[1] || 0) + log[p]; }
  return dues.map(q => q[1]);
}
/* regular deposits: the average of the last three, and how often they have really been landing.
   null when there are none, or when two in a row are missing (it has stopped) */
export function deposits(B, d) {
  const c = B.checks.filter(([k]) => k <= iso(d) && D(k) > addD(d, -183)); if (!c.length) return null;
  const byDay = {}; for (const [k, a] of c) byDay[k] = (byDay[k] || 0) + a;
  const ks = Object.keys(byDay).sort(), last = D(ks[ks.length - 1]), gaps = ks.slice(1).map((k, i) => diff(D(ks[i]), D(k))).sort((a, b) => a - b);
  /* a single deposit is taken as monthly until a second shows the real rhythm */
  const g = gaps.length ? gaps[Math.floor((gaps.length - 1) / 2)] : 30, per = g <= 10 ? 52 : g <= 14 ? 26 : g <= 22 ? 24 : g <= 45 ? 12 : 365 / g;
  const every = per === 52 ? 7 : per === 26 ? 14 : per === 24 ? 15 : per === 12 ? 30.4 : g, r = ks.slice(-3);
  return { amt: sum(r.map(k => byDay[k])) / r.length, per, every, last, stopped: diff(last, d) > 2 * every, late: diff(last, d) > every * 1.4,
    dom: mid(ks.slice(-4).map(k => { const n = D(k).getDate(); return n > 24 ? n - 31 : n; })) };
}
const regularIncome = (B, d) => { const r = deposits(B, d); return r && !r.stopped ? r.amt * r.per : 0; };
const mid = a => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];
export function actual(S, B, d) {
  const lines = {}, unlogged = []; let exp = 0;
  for (const b of S.bills) { const v = lineActual(b, B, d); if (v == null) { if (planYear(b)) unlogged.push(b); } else exp += lines[b.id] = v; }
  const once = within(B.once, addM(d, -12), d); exp += once;
  /* today only counts once it's logged */
  const e = iso(d) === iso(today()) && !B.known.has(iso(d)) ? addD(d, -1) : d;
  /* rideshare: exactly the last two weeks. A day with nothing logged earned nothing. */
  const rs = within(B.rs, addD(e, -14), e) / 14 * 365, job = regularIncome(B, d), other = within(B.other, addM(d, -12), d), inc = job + rs + other;
  let drove = 0; for (let i = 0; i < 7; i++) if (B.rs[iso(addD(e, -i))]) drove++;
  return { exp, once, lines, unlogged, job, rs, other, inc, drove, util: inc > 0 ? exp / inc * 100 : null };
}
/* driving days in the last seven against the weekly target: a reminder only, it changes no numbers */
export function drivingTarget(S) { return Math.max(0, Math.min(7, num({ ...RS, ...(S.rs || {}) }.days || RS.days))); }
/* utilization day by day. The first month is skipped, because a month of data is the least that says anything. */
export function utilSeries(S, B, from, to) {
  if (!B.first) return [];
  let d = D(B.first); if (addD(d, 30) <= to) d = addD(d, 30); if (d < from) d = from;
  const out = []; for (; d <= to; d = addD(d, 1)) out.push({ d, u: actual(S, B, d).util });
  return out;
}

/* ---------- looking ahead ----------
   Two versions of the future, both fed to forecast():
     plan()     exactly what was typed into Setup
     estimate() pessimistic on purpose: for every item, the higher spending figure and the lower income
                figure, whether that comes from the plan or from the check book. Due dates and pay dates
                are the ones the check book shows, where it has enough to show them. */
export function plan(S) {
  const inc = income(S), I = S.income, lines = {}; let exp = 0;
  for (const b of S.bills) exp += lines[b.id] = planYear(b);
  const dow = +{ ...RS, ...(S.rs || {}) }.dow;
  if (rideHours(S)) { const rs = hourlyGross(S), amt = num(I.other), day = Math.min(28, Math.max(1, +I.otherDom || 1));
    return { exp, once: 0, lines, dom: {}, job: amt * 12, rs, inc: amt * 12 + rs, dow, pay: { amt, per: 12, has: amt > 0, on: d => d.getDate() === day } }; }
  const rs = num((S.rs || {}).avg) * drivingTarget(S) * 365 / 7;
  return { exp, once: 0, lines, dom: {}, job: inc.net, rs, inc: inc.net + rs, dow,
    pay: { amt: inc.check, per: inc.per, has: inc.check > 0 && (I.freq === 'semimonthly' || !!I.next), on: d => payOn(d, I) } };
}
export function estimate(S, B, d) {
  const P = plan(S), lines = {}, dom = {}; let exp = 0;
  for (const b of S.bills) { exp += lines[b.id] = Math.max(P.lines[b.id], lineYear(b, B, d)); const m = realDay(b, B, d); if (m) dom[b.id] = m; }
  /* one-offs: everything counts at the pace of the last three months, so a surprise fades out after that */
  const once = B.first ? within(B.once, addM(d, -3), d) / Math.max(30, Math.min(diff(addM(d, -3), d), diff(D(B.first), d) + 1)) * 365 : 0; exp += once;
  const low = (planned, real) => planned > 0 ? Math.min(planned, real) : real;
  const r = deposits(B, d), job = r ? low(P.job, r.stopped ? 0 : r.amt * r.per) : P.job;
  const pay = !r ? P.pay : { amt: job / r.per, per: r.per, has: job > 0, on: r.per === 12
    ? x => x.getDate() === (r.dom > 0 ? r.dom : dim(x.getFullYear(), x.getMonth()) + r.dom)
    : x => { const k = diff(r.last, x); return k > 0 && Math.floor(k / r.every) !== Math.floor((k - 1) / r.every); } };
  const rs = B.known.size >= 14 ? low(P.rs, actual(S, B, d).rs) : P.rs;
  return { exp, once, lines, dom, job, rs, inc: job + rs, dow: P.dow, pay };
}
/* the day of the month a fixed bill really gets paid, once two payments show it */
function realDay(b, B, d) {
  if (b.int !== 'monthly' || !num(b.amt)) return 0;
  const due = Math.min(28, Math.max(1, +b.dom || 1)), off = [];
  for (const k of Object.keys(B.out[b.id] || {}).sort().reverse()) { const p = D(k); if (p > d) continue; if (off.length === 4) break;
    const near = [-1, 0, 1].map(m => diff(new Date(p.getFullYear(), p.getMonth() + m, due), p)); off.push(near.reduce((a, x) => Math.abs(x) < Math.abs(a) ? x : a)); }
  return off.length < 2 ? 0 : Math.max(1, Math.min(28, due + mid(off)));
}
/* things that should be in the check book by now and aren't. They stay in the forecast either way.
   A bill is given ten days past its due date. */
export function missing(S, B, d) {
  const out = []; if (!B.first) return out;
  for (const b of S.bills) { if (b.int !== 'monthly' || !num(b.amt)) continue;
    const dom = Math.min(28, Math.max(1, +b.dom || 1)); let u = new Date(d.getFullYear(), d.getMonth(), dom); if (addD(u, 10) > d) u = addM(u, -1);
    if (u < D(B.first)) continue;
    const pays = Object.keys(B.out[b.id] || {}).filter(k => k <= iso(d)).sort(); if (pays.some(k => Math.abs(diff(u, D(k))) <= 15)) continue;
    const last = pays[pays.length - 1] || null; out.push({ kind: 'bill', id: b.id, name: b.name || 'A bill', due: iso(u), last, amt: last ? B.out[b.id][last] : num(b.amt) }); }
  const r = deposits(B, d); if (r && r.late) out.push({ kind: 'job', name: 'Regular deposit', due: iso(d), last: iso(r.last), amt: null });
  return out;
}

/* ---------- accounts ---------- */
export const RANK = { checking: 0, savings: 1, mm: 2 };
export const capOf = a => a.type === 'mm' ? Infinity : (a.max === '' || a.max == null ? 1000 : num(a.max));
export const yld = a => a.type !== 'mm' ? 0 : (a.yld === '' || a.yld == null ? 3.5 : num(a.yld)) / 100;
/* card APR: blank = 29.99%, a common ceiling (penalty) rate; several cards blend by balance */
const aprOf = a => (a.apr === '' || a.apr == null ? 29.99 : num(a.apr)) / 100;
export function cardApr(S) { const c = S.accounts.filter(a => a.type === 'cc'); if (!c.length) return .2999; const w = sum(c.map(a => Math.abs(num(a.bal)))); return w ? sum(c.map(a => Math.abs(num(a.bal)) * aprOf(a))) / w : aprOf(c[0]); }
export const cash = S => sum(S.accounts.map(x => x.type === 'cc' ? 0 : num(x.bal)));
export const owed = S => sum(S.accounts.map(x => x.type === 'cc' ? Math.abs(num(x.bal)) : 0));

/* ---------- day-by-day forecast ----------
   Pay goes to checking; spending draws checking, then savings, then money market, then the card.
   At the end of each day, checking above its maximum pays the card first, and only what's left moves on
   to savings. Savings never pays the card. With a money market, cash above every maximum pays it too.
   `E` is an estimate() or a plan().
   S.balDate says the balances are as of the END of that day, so anything due since then is still applied
   and nothing up to then is counted twice. `extra` = additional take-home a month. */
export function forecast(S, E, days, evDays, extra = 0) {
  const t0 = today(), out = [], apr = cardApr(S);
  const base = S.balDate && S.balDate <= iso(t0) && diff(D(S.balDate), t0) <= 45 ? addD(D(S.balDate), 1) : t0;
  const check = E.pay.amt, hasPay = E.pay.has, xc = extra * 12 / E.pay.per, rsWk = E.rs / 52;
  /* each line's amount per due date; one-offs, and lines with no schedule or no planned amount, are spread evenly over every day */
  const dated = []; let drip = E.once / 365;
  for (const b of S.bills) { const y = E.lines[b.id]; if (!(y > 0)) continue;
    if (!num(b.amt) || (STEP[b.int] && !b.next)) drip += y / 365; else dated.push([E.dom[b.id] ? { ...b, dom: E.dom[b.id] } : b, y / INT[b.int][1]]); }
  const A = S.accounts.filter(a => a.type !== 'cc').map(a => ({ type: a.type, bal: num(a.bal), r: yld(a), cap: capOf(a), cur: 0, prev: 0 }));
  if (!A.length) A.push({ type: 'checking', bal: 0, r: 0, cap: Infinity, cur: 0, prev: 0 });
  const order = [...A].sort((a, b) => RANK[a.type] - RANK[b.type]), home = order[0], last = order[order.length - 1];
  const single = order.length === 1; last.cap = Infinity;
  const floor = single ? Math.max(capOf(S.accounts.find(a => a.type !== 'cc') || { max: 1000 }), 0) : sum(order.slice(0, -1).map(x => x.cap));
  let card = owed(S), short = 0;
  const pay = (from, most) => { const p = Math.min(card, Math.max(0, most), Math.max(0, from.bal)); if (p < .005) return 0; from.bal -= p; card -= p; if (card < .005) card = 0; return p; };
  const checkings = order.filter(a => a.type === 'checking');
  /* assume the balance sat there all month so far (and all last month if the 3rd hasn't come) */
  for (const a of A) if (a.r && a.bal > 0) { const dr = a.bal * a.r / 365; a.cur = dr * (t0.getDate() - 1); if (t0.getDate() <= 3) a.prev = dr * dim(t0.getFullYear(), t0.getMonth() - 1); }
  const spend = v => { for (const a of order) { if (v <= 0) break; if (a.bal > 0) { const t = Math.min(a.bal, v); a.bal -= t; v -= t; } } if (v > .005) { card += v; short += v; } };
  for (let i = Math.min(0, diff(t0, base)); i <= days; i++) {
    const d = addD(t0, i), act = d >= base, ev = [], keep = i >= 0 && i <= evDays; let int = 0, cint = 0; short = 0;
    if (act) {
      if (i > 0 && d.getDate() === 1) for (const a of A) { a.prev += a.cur; a.cur = 0; }
      if (hasPay && E.pay.on(d)) { home.bal += check + xc; if (keep) ev.push(['Regular deposit', check + xc]); }
      else if (!hasPay && extra && d.getDate() === 1) home.bal += extra;
      if (rsWk > .005 && d.getDay() === E.dow) { home.bal += rsWk; if (keep) ev.push(['Rideshare payout', rsWk]); }
      for (const [b, a] of dated) if (dueOn(b, d)) { spend(a); if (keep) ev.push([b.name || 'Bill', -a]); }
      if (drip) spend(drip);
      const ds = iso(d); for (const o of S.once) if (o.date === ds && num(o.amt)) { spend(num(o.amt)); if (keep) ev.push([o.name || 'One-time cost', -num(o.amt)]); }
      if (d.getDate() === 3) for (const a of A) if (a.prev) { a.bal += a.prev; int += a.prev; a.prev = 0; }
      let paid = 0;
      if (card > 0) for (const a of checkings) paid += pay(a, a.bal - (a === last ? floor : a.cap));
      for (let k = 0; k < order.length - 1; k++) { const a = order[k]; if (a.bal > a.cap) { order[k + 1].bal += a.bal - a.cap; a.bal = a.cap; } }
      if (card > 0 && last.type === 'mm') paid += pay(last, sum(A.map(x => x.bal)) - floor);
      if (paid && keep) ev.push(['Credit card payment', -paid]);
      if (card > 0) { cint = card * apr / 365; card += cint; }
      if (short && keep) ev.push([`Out of cash: $${short.toFixed(2)} put on the card`, null]);
      if (int && keep) ev.push(['Money market interest', int]);
      for (const a of A) if (a.r && a.bal > 0) a.cur += a.bal * a.r / 365;
    }
    if (i < 0) continue;
    const parts = { checking: 0, savings: 0, mm: 0 }; let bal = 0, mmY = 0;
    for (const a of A) { parts[a.type] += a.bal; bal += a.bal; if (a.r && a.bal > 0) mmY += a.bal * a.r; }
    out.push({ d, bal, ev, int, parts, card: -card, short, cint, mmY });
  }
  return out;
}
/* index of the last day the card still carries a balance, or -1 */
export const lastDebt = G => { for (let i = G.length - 1; i >= 0; i--) if (G[i].card < -.005) return i; return -1; };

/* ---------- "does it add up?" ----------
   Compares how far cash minus cards really moved between the two latest end-of-day balances with what was
   logged in between. Rideshare counts when the payout lands, not when it was earned. */
export function balanceCheck(S, days, upTo) {
  const ids = S.accounts.map(a => a.id), sign = Object.fromEntries(S.accounts.map(a => [a.id, a.type === 'cc' ? -1 : 1]));
  const full = Object.keys(days).filter(d => d <= upTo && days[d].bal && ids.every(i => days[d].bal[i] !== '' && days[d].bal[i] != null)).sort();
  if (full.length < 2) return null;
  const [a, b] = full.slice(-2), net = d => sum(ids.map(i => sign[i] * Math.abs(num(days[d].bal[i])) * (sign[i] > 0 && num(days[d].bal[i]) < 0 ? -1 : 1)));
  let logged = 0, unknown = 0;
  for (let d = addD(D(a), 1); d <= D(b); d = addD(d, 1)) { const x = days[iso(d)]; if (!known(x)) { unknown++; continue; }
    logged += sum((x.in || []).filter(i => i.src !== 'rideshare').map(i => num(i.amt))) - sum((x.out || []).map(o => num(o.amt))); }
  const moved = net(b) - net(a);
  return { from: a, to: b, moved, logged, gap: moved - logged, unknown };
}
