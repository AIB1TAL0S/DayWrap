// DayWrap — "no activity" notice for an empty day (holiday, tracker off). Skips the AI step.
const item = $input.first().json;
const NL = String.fromCharCode(10);
const dateLabel = DateTime.fromISO(item.date, { zone: 'Asia/Manila' }).toFormat('MMM d');
const log = { date, trackedH: 0, activeH: 0, idleH: 0, productiveH: 0, productivePct: 0, headcount: 0, longDayCount: 0, lowDataCount: 0, aiAccepted: false, aiAttempt: 0, path: 'no data', mock: Boolean(item.useMock) };
return [{ json: { ...item, report: `Daily Team Report, ${dateLabel}${NL}${NL}No activity recorded.`, log } }];
