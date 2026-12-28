// DayWrap step 10b — restore names and build the message text.
// Names never left this workflow before this point; codes (E1, E2…) are mapped back here only.
const item = $input.first().json;
const { employees, summary, date, useMock, ai, aiNote } = item;

const names = Object.fromEntries(employees.map((e) => [e.code, e.name]));
// Newline built at runtime: the n8n SDK mangles backslash escapes inside Code-node source.
const NL = String.fromCharCode(10);
const restoreNames = (text) => text.replace(/\bE(\d+)\b/g, (_, n) => names[`E${n}`] ?? `E${n}`);
const dateLabel = DateTime.fromISO(date, { zone: 'Asia/Manila' }).toFormat('MMM d');

const lines = [];
lines.push(`Daily Team Report, ${dateLabel}${useMock ? ' (sample data)' : ''}`);
lines.push('');
// The code line is authoritative; the AI headline is kept only when it adds something beyond it.
const teamLine = `The team tracked ${summary.trackedH.toFixed(1)} h, with ${summary.productivePct}% productive time.`;
if (ai && !/tracked|productive/i.test(ai.headline)) lines.push(restoreNames(ai.headline));
lines.push('');
lines.push(teamLine);
lines.push('');
lines.push('Name    Tracked  Active  Idle  Productive');
for (const e of employees) {
  lines.push(`${names[e.code].padEnd(7)} ${e.trackedH.toFixed(1).padStart(7)}  ${e.activeH.toFixed(1).padStart(6)}  ${e.idleH.toFixed(1).padStart(4)}  ${String(e.productivePct + '%').padStart(10)}`);
}

// Follow-ups: one code-generated line per long day (authoritative), then AI suggestions that are about
// someone else: an AI line that names a long-day employee restates the code line.
const longDayCodes = new Set(employees.filter((e) => e.longDay).map((e) => e.code));
const mentions = (text, codes) => [...codes].some((c) => text.split(names[c]).length > 1);
const aiFollowUps = ai ? ai.followUps.map(restoreNames).filter((f) => !mentions(f, longDayCodes)) : [];
const longDayFollowUps = employees.filter((e) => e.longDay).map((e) => `${names[e.code]} tracked ${e.trackedH.toFixed(1)} h. Check whether the workload needs adjusting.`);
const followUps = [...new Set([...longDayFollowUps, ...aiFollowUps])];
if (followUps.length) lines.push('', 'Follow up', ...followUps.map((f) => `- ${f}`));
if (!ai) lines.push('', aiNote);

// One row for the dashboard table (Data Table node reads these fields by name).
const log = {
  date, trackedH: summary.trackedH, activeH: summary.activeH, idleH: summary.idleH, productiveH: summary.productiveH,
  productivePct: summary.productivePct, headcount: summary.headcount, longDayCount: summary.longDayCount, lowDataCount: summary.lowDataCount,
  aiAccepted: Boolean(ai), aiAttempt: item.aiAttempt ?? 0, path: 'report', mock: Boolean(useMock)
};
return [{ json: { ...item, report: lines.join(NL), log } }];
