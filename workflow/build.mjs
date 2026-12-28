// Builds workflow/daywrap-report.sdk.ts from the Code-node scripts in workflow/code/.
// Run: node workflow/build.mjs  → validate with the n8n MCP `validate_workflow` tool.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// The SDK tokenizer treats an unpaired apostrophe inside a Code-node string as a quote opener and reports
// "Unterminated string constant" at the next node, so refuse to build such a file.
const readCode = (f) => {
  const src = readFileSync(join(here, 'code', f), 'utf8');
  const bad = src.split('\n').findIndex((l) => (l.match(/'/g) ?? []).length % 2 === 1);
  if (bad >= 0) throw new Error(`code/${f}:${bad + 1} has an unpaired apostrophe: ${src.split('\n')[bad]}`);
  return src;
};
const code = (f) => JSON.stringify(readCode(f));

// SDK object literals only accept single-quoted strings: a double-quoted key/string in an `output` sample
// makes the creator silently drop the node. Emit samples as JS literals with single quotes.
const jsString = (str) => "'" + str.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const jsLiteral = (value) => {
  if (typeof value === 'string') return jsString(value);
  if (value === null) return 'null';
  if (typeof value === 'object' && Array.isArray(value)) return '[' + value.map(jsLiteral).join(', ') + ']';
  if (typeof value === 'object') return '{ ' + Object.entries(value).map(([k, v]) => k + ': ' + jsLiteral(v)).join(', ') + ' }';
  return String(value);
};

// One line: the SDK string parser does not honor newline escapes inside single-quoted strings.
const SYSTEM_PROMPT = 'You write a short daily team report from the JSON provided. Rules: use only numbers that appear in the JSON and do not calculate new ones; do not rank people or judge their effort or character; treat a low data flag as something to check (leave, tracker problem), not as poor performance; keep it under 120 words. Return only JSON of this shape: {"headline": "", "highlights": [""], "followUps": [""]}';

const booleanCheck = (name, field) => `ifElse({
  version: 2.2,
  config: {
    name: '${name}',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{ leftValue: expr('{{ $json.${field} }}'), operator: { type: 'boolean', operation: 'true' } }],
        combinator: 'and'
      }
    }
  }
})`;

const httpNode = (name, path, sample) => `node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: '${name}',
    parameters: {
      method: 'GET',
      url: expr('{{ "https://app.insightful.io/api/v1${path}${path.includes('?') ? '&' : '?'}start=" + $('Config').first().json.start + "&end=" + $('Config').first().json.end }}'),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpTemplatedCustomAuth',
      sendQuery: false,
      options: { timeout: 30000, response: { response: { responseFormat: 'json' } } }
    },
    credentials: { httpTemplatedCustomAuth: newCredential('Insightful API token') },
    onError: 'continueErrorOutput',
    executeOnce: true
  },
  output: ${jsLiteral([sample])}
})`;

const codeNode = (name, file, sample, extra = '') => `node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: { name: '${name}', parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: ${code(file)} }, executeOnce: true${extra} },
  output: ${jsLiteral([sample])}
})`;

const chainNode = (name, text, position, modelName) => `node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: '${name}',
    parameters: {
      promptType: 'define',
      text: ${text},
      messages: {
        messageValues: [{ type: 'SystemMessagePromptTemplate', message: ${jsString(SYSTEM_PROMPT)} }]
      }
    },
    subnodes: { model: ${modelName} },
    onError: 'continueRegularOutput',
    position: [${position}]
  },
  output: [{ text: '{"headline":"","highlights":[],"followUps":[]}' }]
})`;


// One model node per LLM Chain (the SDK attaches a subnode to a single parent; sharing one drops nodes).
// OpenAI-compatible endpoint; responsesApiEnabled=false so it hits /chat/completions.
const kilocodeModelNode = (name, position) => `languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi',
  version: 1.3,
  config: {
    name: '${name}',
    parameters: {
      model: { __rl: true, mode: 'id', value: 'kilo-auto/free' },
      responsesApiEnabled: false,
      temperature: 0.2,
      responseFormat: 'json_object',
      options: { baseURL: 'https://ai-gateway.kilo.ai/api/v1', timeout: 60000 }
    },
    credentials: { openAiApi: newCredential('Kilocode API') },
    position: [${position}]
  }
})`;

// ---------- Deliver (step 11) ----------
// One Brevo email node per terminal path (no Slack workspace configured, so no channel switch).
const delivery = (tag, label) => `
// Brevo HTTP API (credential: Brevo API key). Sender must be a Brevo-verified address; it comes from Config.
const sendEmail${tag} = node({
  type: 'n8n-nodes-base.sendInBlue',
  version: 1,
  config: {
    name: 'Send Email${label ? ' ' + label : ''}',
    parameters: {
      resource: 'email',
      operation: 'send',
      sendHTML: false,
      sender: expr('{{ $json.sender }}'),
      receipients: expr('{{ $json.recipient }}'),
      subject: expr('{{ "Daily Team Report " + $json.date }}'),
      textContent: expr('{{ $json.report }}')
    },
    credentials: { sendInBlueApi: newCredential('Brevo API') },
    onError: 'stopWorkflow'
  },
  output: [{ messageId: 'sent' }]
});`;

// Dashboard feed: one row per delivered report in the "DayWrap Reports" Data Table (read by the DayWrap Dashboard workflow).
// A logging failure must never cost the report, so it sits inline with onError continue.
const LOG_COLUMNS = ['date', 'trackedH', 'activeH', 'idleH', 'productiveH', 'productivePct', 'headcount', 'longDayCount', 'lowDataCount', 'aiAccepted', 'aiAttempt', 'path', 'mock'];
const LOG_TYPES = { date: 'string', path: 'string', aiAccepted: 'boolean', mock: 'boolean' }; // everything else is a number
const LOG_SCHEMA = '[' + LOG_COLUMNS.map((c) => `{ id: '${c}', displayName: '${c}', required: false, defaultMatch: false, display: true, type: '${LOG_TYPES[c] ?? 'number'}', canBeUsedToMatch: true }`).join(', ') + ']';
const LOG_VALUES = '{ ' + LOG_COLUMNS.map((c) => `${c}: expr('{{ $json.log.${c} }}')`).join(', ') + ' }';
const logReport = (tag, label) => `const logReport${tag} = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Log Report${label ? ' ' + label : ''}',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'name', value: 'DayWrap Reports' },
      // One row per day: a re-run (manual test, or a retried production run) replaces the row for that date.
      filters: { conditions: [{ keyName: 'date', condition: 'eq', keyValue: expr('{{ $json.log.date }}') }] },
      columns: { mappingMode: 'defineBelow', value: ${LOG_VALUES}, schema: ${LOG_SCHEMA} }
    },
    onError: 'continueRegularOutput'
  },
  // Emits only the inserted row, so it must branch off the delivery chain, never sit inside it.
  output: [{ id: 1, date: '2026-12-28', trackedH: 25, productivePct: 70, path: 'report' }]
});

`;

const source = `import { workflow, node, trigger, ifElse, languageModel, expr, newCredential, sticky } from '@n8n/workflow-sdk';

// ---------- Triggers ----------
// Manual run is safe to click: Config sets useMock=true. Flip it there for live Insightful data.
const manualTrigger = trigger({
  type: 'n8n-nodes-base.manualTrigger',
  version: 1,
  config: { name: 'Manual Run' },
  output: [{}]
});

// Mon–Fri 18:00 Asia/Manila. The workflow timezone (set in settings) drives $now below.
const scheduleTrigger = trigger({
  type: 'n8n-nodes-base.scheduleTrigger',
  version: 1.4,
  config: {
    name: 'Weekdays 18:00',
    parameters: {
      rule: {
        interval: [{ field: 'weeks', triggerAtDay: [1, 2, 3, 4, 5], triggerAtHour: 18, triggerAtMinute: 0 }]
      }
    }
  },
  output: [{}]
});

// ---------- Config (step 2) ----------
const config = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Config',
    parameters: {
      mode: 'manual',
      includeOtherFields: false,
      assignments: {
        assignments: [
          { id: 'use-mock', name: 'useMock', value: true, type: 'boolean' },
          { id: 'recipient', name: 'recipient', value: 'you@example.com', type: 'string' },
          { id: 'sender', name: 'sender', value: 'sender@example.com', type: 'string' },
          { id: 'long-day-hours', name: 'longDayHours', value: 9, type: 'number' },
          { id: 'low-data-hours', name: 'lowDataHours', value: 4, type: 'number' },
          { id: 'date', name: 'date', value: expr('{{ $now.setZone("Asia/Manila").toISODate() }}'), type: 'string' },
          { id: 'start', name: 'start', value: expr('{{ $now.setZone("Asia/Manila").startOf("day").toMillis() }}'), type: 'number' },
          { id: 'end', name: 'end', value: expr('{{ $now.toMillis() }}'), type: 'number' }
        ]
      }
    },
    executeOnce: true
  },
  output: [{ useMock: true, recipient: 'you@example.com', sender: 'sender@example.com', longDayHours: 9, lowDataHours: 4, date: '2026-12-28', start: 1798128000000, end: 1798153200000 }]
});

// ---------- Mock vs live (step 3) ----------
const isMock = ${booleanCheck('Mock or Live?', 'useMock')};

// ---------- Live Insightful API (steps 4–6) ----------
// Auth lives in the "Insightful API token" Header Auth credential (template {"headers":{"Authorization":"Bearer {{api_key}}"}}).
// Paths/params per https://developers.insightful.io/ — confirm against the Postman collection before going live;
// 01_normalize.js is the only place that maps response fields.
const getEmployees = ${httpNode('Get Employees', '/employee', { employees: [{ id: 'e1', name: 'Alex', trackedMs: 28800000 }] })};
const getActivity = ${httpNode('Get Activity', '/analytics/activity', { start: 1798128000000, end: 1798153200000, activity: [{ employeeId: 'e1', activeMs: 24480000 }] })};
const getProductivity = ${httpNode('Get Productivity', '/analytics/productivity', { start: 1798128000000, end: 1798153200000, productivity: [{ employeeId: 'e1', productiveMs: 20160000 }] })};

// Section 8: a failed HTTP request goes to Alert Failure, which is delivered like a report.
// 401 → "check the token". 429/5xx retries (60 s, up to 3 tries) are a node-level setting applied after creation.
const alertFailure = ${codeNode('Alert Failure', '06_alert_failure.js', { recipient: 'you@example.com', sender: 'sender@example.com', date: '2026-12-28', report: 'DayWrap alert', alert: true })};

// ---------- Normalize (step 7) ----------
// Tree-shaped graph: every node has exactly one inbound edge (the SDK creator drops a path when an IF's
// branches converge). Mock and live each get their own copy of the same script.
const normalizeMock = ${codeNode('Normalize (mock)', '01_normalize.js', { hasData: true, summary: { trackedH: 25, productivePct: 70 } })};
const normalizeLive = ${codeNode('Normalize (live)', '01_normalize.js', { hasData: true, summary: { trackedH: 25, productivePct: 70 } })};

// ---------- No-data gate (step 8) ----------
const hasDataCheck = ${booleanCheck('Has Data?', 'hasData')};
const noDataNotice = ${codeNode('No Data Notice', '05_no_data.js', { recipient: 'you@example.com', sender: 'sender@example.com', date: '2026-12-28', report: 'Daily Team Report, Dec 28 — No activity recorded.', log: { date: '2026-12-28', trackedH: 25, activeH: 21.5, idleH: 3.5, productiveH: 17.4, productivePct: 70, headcount: 3, longDayCount: 1, lowDataCount: 0, aiAccepted: true, aiAttempt: 1, path: 'report', mock: true } })};

// ---------- AI (step 9) ----------
// Only these two nodes talk to the model. Their input is \`payload\` (codes + numbers), never names.
const kilocodeModel = ${kilocodeModelNode('Kilocode Model', '1300, 520')};
const kilocodeModelRetry = ${kilocodeModelNode('Kilocode Model (retry)', '1620, 520')};

const writeSummary = ${chainNode('Write Summary', "expr('{{ JSON.stringify($json.payload) }}')", '1300, 300', 'kilocodeModel')};
const retrySummary = ${chainNode('Retry Summary', "expr('{{ JSON.stringify($json.payload) + \"\\\\n\\\\nPrevious reply rejected: \" + $json.reason + \". Use only numbers from the input.\" }}')", '1620, 300', 'kilocodeModelRetry')};

// ---------- Validate + format (step 10) ----------
const validateAi = ${codeNode('Validate AI', '03_validate_ai.js', { accept: true, ai: { headline: '' } })};
const acceptCheck = ${booleanCheck('Accept or Retry?', 'accept')};
// Second attempt is always final: the script falls back to a numbers-only report when aiAttempt >= 1.
const validateRetry = ${codeNode('Validate Retry', '03_validate_ai.js', { accept: true, ai: null })};
// Two terminal Format nodes, one per branch: the SDK creator drops a path whose end node is shared
// with a sibling branch (convergence), so each branch gets its own copy of the same script.
const formatReport = ${codeNode('Format Report', '04_format_report.js', { recipient: 'you@example.com', sender: 'sender@example.com', date: '2026-12-28', report: 'Daily Team Report, Dec 28 (sample data)', log: { date: '2026-12-28', trackedH: 25, activeH: 21.5, idleH: 3.5, productiveH: 17.4, productivePct: 70, headcount: 3, longDayCount: 1, lowDataCount: 0, aiAccepted: true, aiAttempt: 1, path: 'report', mock: true } })};
const formatRetryReport = ${codeNode('Format Retry Report', '04_format_report.js', { recipient: 'you@example.com', sender: 'sender@example.com', date: '2026-12-28', report: 'Daily Team Report, Dec 28 (sample data)', log: { date: '2026-12-28', trackedH: 25, activeH: 21.5, idleH: 3.5, productiveH: 17.4, productivePct: 70, headcount: 3, longDayCount: 1, lowDataCount: 0, aiAccepted: true, aiAttempt: 1, path: 'report', mock: true } })};

// ---------- Deliver (step 11) ----------
// One Brevo email node per terminal path; terminal Code nodes pass channel, recipient and sender through from Config.
${delivery('')}
${delivery('Retry', 'Retry')}
${delivery('NoData', 'No Data')}
${delivery('Alert', 'Alert')}
${logReport('', '')}
${logReport('Retry', 'Retry')}
${logReport('NoData', 'No Data')}

const notes = sticky(
  'DayWrap — AI Daily Team Report. MOCK MODE IS ON (Config: useMock); set it to false for live Insightful data. PRIVACY: the model only sees payload (E1, E2 and numbers); names are restored in Format Report right before delivery. Email via Brevo. Every delivered report is logged to the "DayWrap Reports" data table for the dashboard (open /webhook/daywrap). Mock runs: read the report field from the Format Report output.',
  [config, normalizeMock, writeSummary, formatReport],
  { color: 3 }
);

export default workflow('daywrap-report', 'DayWrap Report')
  .add(notes)
  .add(scheduleTrigger)
  .to(config)
  .add(manualTrigger)
  .to(config)
  .to(isMock.onTrue(normalizeMock).onFalse(getEmployees))
  .add(getEmployees.to(getActivity).to(getProductivity).to(normalizeLive))
  .add(normalizeMock.to(hasDataCheck))
  .add(normalizeLive.to(hasDataCheck))
  .add(hasDataCheck.onTrue(writeSummary).onFalse(noDataNotice))
  .add(writeSummary.to(validateAi).to(acceptCheck))
  .add(acceptCheck.onTrue(formatReport).onFalse(retrySummary))
  .add(formatReport.to(sendEmail))
  .add(retrySummary.to(validateRetry).to(formatRetryReport))
  .add(formatRetryReport.to(sendEmailRetry))
  .add(noDataNotice.to(sendEmailNoData))
  .add(formatReport.to(logReport))
  .add(formatRetryReport.to(logReportRetry))
  .add(noDataNotice.to(logReportNoData))
  .add(alertFailure.to(sendEmailAlert))
  .add(getEmployees.onError(alertFailure), getActivity.onError(alertFailure), getProductivity.onError(alertFailure));
`;

const out = join(here, 'daywrap-report.sdk.ts');
writeFileSync(out, source);
console.log('wrote', out, source.length, 'chars');
