// DayWrap dashboard: rows from the "DayWrap Reports" data table -> one HTML page.
// __DATA__ is filled here; the shell itself is embedded by the generator (Code nodes cannot read files).
const PAGE = __HTML__;
const COLS = ['date', 'trackedH', 'activeH', 'idleH', 'productiveH', 'productivePct', 'headcount', 'longDayCount', 'lowDataCount', 'aiAccepted', 'aiAttempt', 'path', 'mock'];
const rows = $input.all().map(({ json }) => Object.fromEntries(COLS.map((c) => [c, json[c]])));
// Only per-day aggregates are shown; employee-level rows never reach this table (privacy, same rule as the model payload).
// Function replacer: a JSON string may contain $ sequences that a string replacer would interpret.
const page = PAGE.replace('__DATA__', () => JSON.stringify(rows));
return [{ json: { html: page } }];
