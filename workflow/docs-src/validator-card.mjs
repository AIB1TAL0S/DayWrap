// Runs the REAL workflow/code/03_validate_ai.js with n8n's $ / $input shims, against the real exec-35 payload.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'code', '03_validate_ai.js'), 'utf8');
const payload = {"date":"2026-12-28","employees":[{"code":"E1","trackedH":8,"activeH":6.8,"productiveH":5.6,"productivePct":70,"longDay":false,"lowData":false},{"code":"E2","trackedH":7.5,"activeH":6.6,"productiveH":5.4,"productivePct":72,"longDay":false,"lowData":false},{"code":"E3","trackedH":9.5,"activeH":8.1,"productiveH":6.4,"productivePct":67,"longDay":true,"lowData":false}],"summary":{"headcount":3,"trackedH":25,"activeH":21.5,"idleH":3.5,"productiveH":17.4,"productivePct":70,"longDayCount":1,"lowDataCount":0}};
const normalizeItem = { payload, date: '2026-12-28', employees: [{ code: 'E1', name: 'Alex' }, { code: 'E2', name: 'Bea' }, { code: 'E3', name: 'Carlo' }], useMock: true, sender: 'x', recipient: 'y' };

const cases = [
  ['attempt 1 — model invents a figure', '{"headline":"Team at 93% productivity","highlights":["E3 logged 9.5 hours"],"followUps":[]}', false],
  ['attempt 2 — model invents another',  '{"headline":"Solid day","highlights":["Team total of 27 hours"],"followUps":[]}', true],
  ['attempt 1 — model sticks to payload','{"headline":"2026-12-28: team tracked 25 hours","highlights":["E3 logged 9.5 hours, a long day"],"followUps":["Check E3 workload"]}', false],
];
const run = (text, validateAiRan) => {
  const node = (name) => ({ isExecuted: name === 'Normalize (mock)' || (name === 'Validate AI' && validateAiRan), first: () => ({ json: normalizeItem }) });
  const fn = new Function('$', '$input', src);
  return fn(node, { first: () => ({ json: { text } }) })[0].json;
};
const w = (s) => `\x1b[1;37m${s}\x1b[0m`;
for (const [label, text, ran] of cases) {
  const r = run(text, ran);
  console.log(w(`▶ ${label}`));
  console.log(`  model reply  ${text}`); console.log('');
  const v = r.ai ? '\x1b[1;32mACCEPT\x1b[0m' : r.accept ? '\x1b[1;33mGIVE UP\x1b[0m' : '\x1b[1;31mREJECT\x1b[0m';
  console.log(`  ${v}  attempt ${r.aiAttempt}${r.reason ? `  reason: ${r.reason}` : ''}`);
  console.log(`  ${r.aiNote}`); const next = r.ai ? 'AI follow-ups rendered in the email' : r.accept ? 'numbers-only report, still emailed' : 'retry the model once';
  console.log(`  → ${next}`); console.log('');
}

const esc=(t)=>t.replace(/&/g,'&amp;').replace(/</g,'&lt;');
