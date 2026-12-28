// Builds daywrap-dashboard.sdk.ts: GET /daywrap -> last rows of "DayWrap Reports" -> HTML page.
// Run: node workflow/build-dashboard.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const readCode = (f) => {
  const src = readFileSync(join(here, 'code', f), 'utf8');
  const bad = src.split('\n').findIndex((l) => (l.match(/'/g) ?? []).length % 2 === 1);
  if (bad >= 0) throw new Error(`code/${f}:${bad + 1} has an unpaired apostrophe: ${src.split('\n')[bad]}`);
  return src;
};

// The HTML shell becomes a JS string literal inside the Code node (Code nodes cannot read files at runtime).
const html = readFileSync(join(here, 'dashboard.html'), 'utf8');
const dashboardCode = readCode('07_dashboard.js').replace('__HTML__', JSON.stringify(html));

const source = `import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';

// GET /daywrap — open http://localhost:5678/webhook/daywrap. Production URL (active workflow) only.
const dashboardTrigger = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 21,
  config: {
    name: 'Dashboard Webhook',
    parameters: { httpMethod: 'GET', path: 'daywrap', responseMode: 'responseNode', options: {} }
  },
  output: [{ headers: {}, params: {}, query: {}, body: {} }]
});

// Newest 60 rows; the page re-sorts by date.
const getReports = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get Reports',
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'name', value: 'DayWrap Reports' },
      returnAll: false,
      limit: 60,
      orderBy: true,
      orderByColumn: 'date',
      orderByDirection: 'DESC'
    }
  },
  output: [{ date: '2026-12-28', trackedH: 25, activeH: 21.5, idleH: 3.5, productiveH: 17.4, productivePct: 70, headcount: 3, longDayCount: 1, lowDataCount: 0, aiAccepted: true, aiAttempt: 1, path: 'report', mock: true }]
});

const renderDashboard = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Render Dashboard',
    // No executeOnce: it would run for the first item only and the page would show a single day.
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: ${JSON.stringify(dashboardCode)} }
  },
  output: [{ html: '<!doctype html>' }]
});

const respond = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 15,
  config: {
    name: 'Respond HTML',
    parameters: {
      respondWith: 'text',
      responseBody: expr('{{ $json.html }}'),
      options: { responseCode: 200, responseHeaders: { entries: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }] } }
    }
  },
  output: [{ headers: {}, body: '' }]
});

export default workflow('daywrap-dashboard', 'DayWrap Dashboard')
  .add(dashboardTrigger)
  .to(getReports)
  .to(renderDashboard)
  .to(respond);
`;

const out = join(here, 'daywrap-dashboard.sdk.ts');
writeFileSync(out, source);
console.log('wrote', out, source.length, 'chars');
