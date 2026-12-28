// DayWrap step 7 — normalize Insightful API responses (or mock data) into the data model.
// Computes every metric and flag in code; replaces names with codes before anything reaches the AI.
// Input: { useMock, start, end, channel, longDayHours, lowDataHours } from the Config node,
//        plus `employees`, `activity`, `productivity` when live.
// Config runs on every path; in live mode the direct input is the last HTTP response, so read Config by name.
const cfg = $('Config').first().json;
const MS_PER_HOUR = 3_600_000;

// Only this block changes if the Insightful field names differ from what is expected.
const toHours = (ms) => Number(ms) / MS_PER_HOUR;
const round1 = (n) => Math.round(n * 10) / 10;

let rows;
if (cfg.useMock) {
  rows = [
    { name: 'Alex',  trackedMs: 8.0 * MS_PER_HOUR, activeMs: 6.8 * MS_PER_HOUR, productiveMs: 5.6 * MS_PER_HOUR },
    { name: 'Bea',   trackedMs: 7.5 * MS_PER_HOUR, activeMs: 6.6 * MS_PER_HOUR, productiveMs: 5.4 * MS_PER_HOUR },
    { name: 'Carlo', trackedMs: 9.5 * MS_PER_HOUR, activeMs: 8.1 * MS_PER_HOUR, productiveMs: 6.4 * MS_PER_HOUR },
  ];
} else {
  const employees = $('Get Employees').first().json.employees ?? [];
  const activity = $('Get Activity').first().json.activity ?? [];
  const productivity = $('Get Productivity').first().json.productivity ?? [];
  const activeById = Object.fromEntries(activity.map((a) => [a.employeeId, a.activeMs]));
  const productiveById = Object.fromEntries(productivity.map((p) => [p.employeeId, p.productiveMs]));
  rows = employees.map((e) => ({
    name: e.name,
    trackedMs: e.trackedMs,
    activeMs: activeById[e.id],
    productiveMs: productiveById[e.id],
  }));
}

const longDayHours = cfg.longDayHours ?? 9;
const lowDataHours = cfg.lowDataHours ?? 4;

const employees = rows
  .filter((r) => r.name && Number.isFinite(Number(r.trackedMs)))
  .map((r, i) => {
    const trackedH = round1(toHours(r.trackedMs));
    const activeH = round1(toHours(r.activeMs ?? 0));
    const productiveH = round1(toHours(r.productiveMs ?? 0));
    return {
      code: `E${i + 1}`,
      name: r.name,
      trackedH,
      activeH,
      idleH: round1(trackedH - activeH),
      productiveH,
      productivePct: trackedH > 0 ? Math.round((productiveH / trackedH) * 100) : 0,
      longDay: trackedH > longDayHours,
      lowData: trackedH < lowDataHours,
    };
  });

const sum = (k) => round1(employees.reduce((acc, e) => acc + e[k], 0));
const totalTrackedH = sum('trackedH');
const totalActiveH = sum('activeH');
const totalProductiveH = sum('productiveH');

const summary = {
  headcount: employees.length,
  trackedH: totalTrackedH,
  activeH: totalActiveH,
  idleH: round1(totalTrackedH - totalActiveH),
  productiveH: totalProductiveH,
  productivePct: totalTrackedH > 0 ? Math.round((totalProductiveH / totalTrackedH) * 100) : 0,
  longDayCount: employees.filter((e) => e.longDay).length,
  lowDataCount: employees.filter((e) => e.lowData).length,
};

// `employees` keeps names for the final Code node (restores them for the human report).
// `payload` is the only object ever sent to the model: codes and numbers, no names.
const payload = { date: cfg.date, summary, employees: employees.map(({ code, trackedH, activeH, productiveH, productivePct, longDay, lowData }) => ({ code, trackedH, activeH, productiveH, productivePct, longDay, lowData })) };

return [{ json: { ...cfg, employees, summary, payload, hasData: employees.length > 0 } }];
