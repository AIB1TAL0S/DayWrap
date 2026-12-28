// DayWrap step 10a — validate the AI output.
// (1) parses, (2) shape {headline, highlights[], followUps[]}, (3) every number in the text exists in
// the input payload (the model may not calculate new figures).
// Output `verdict.ok` drives the IF: first failure → retry once; second failure → numbers-only report.
// The LLM Chain node emits only its own text, so read the normalized data from the node that always has it.
const item = $('Normalize (mock)').isExecuted ? $('Normalize (mock)').first().json : $('Normalize (live)').first().json;
const payload = item.payload;
const chainOutput = $input.first().json;
// The LLM Chain node emits only { text }: the model reply is in `text` and nothing else survives it.
const aiRaw = chainOutput.text ?? '';
// This script serves both validators. On the retry path Validate AI already ran, so this is attempt 2.
const aiAttempt = $('Validate AI').isExecuted ? 2 : 1; // 1 = first attempt, 2 = retry (always final)

// Numbers the model may mention: every figure in the payload, in the formats the report prints them.
const allowedNumbers = new Set();
const collectNumbers = (v) => {
  if (typeof v === 'number') {
    allowedNumbers.add(String(v));
    allowedNumbers.add(v.toFixed(1));
    if (Number.isInteger(v)) allowedNumbers.add(String(v));
  } else if (Array.isArray(v)) v.forEach(collectNumbers);
  else if (v && typeof v === 'object') Object.values(v).forEach(collectNumbers);
};
collectNumbers(payload);

// Employee codes (E1, E2…) and the report date are labels, not figures: drop them before scanning for numbers.
const numbersIn = (text) => (String(text ?? '').replace(/\bE\d+\b/g, '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, '').match(/\d+(?:\.\d+)?/g) ?? []);

// Strip an optional Markdown code fence. The fence characters are built at runtime because the n8n
// Workflow SDK parser treats literal backticks in Code-node source as template delimiters.
const FENCE = String.fromCharCode(96).repeat(3);
const fenceRe = new RegExp('^' + FENCE + '(?:json)?\\s*', 'i');
const fenceEndRe = new RegExp('\\s*' + FENCE + '$');
let verdict;
const trimmed = String(aiRaw).trim().replace(fenceRe, '').replace(fenceEndRe, '');
let parsed;
try { parsed = JSON.parse(trimmed); } catch { parsed = null; }

if (!parsed || typeof parsed !== 'object') verdict = { ok: false, reason: 'output is not JSON' };
else if (typeof parsed.headline !== 'string' || !Array.isArray(parsed.highlights) || !Array.isArray(parsed.followUps)
  || !parsed.highlights.every((h) => typeof h === 'string') || !parsed.followUps.every((f) => typeof f === 'string'))
  verdict = { ok: false, reason: 'unexpected JSON shape' };
else {
  const texts = [parsed.headline, ...parsed.highlights, ...parsed.followUps];
  const invented = [...new Set(texts.flatMap(numbersIn).filter((n) => !allowedNumbers.has(n)))];
  if (invented.length) verdict = { ok: false, reason: `numbers not in input: ${invented.join(', ')}` };
  else verdict = { ok: true, headline: parsed.headline, highlights: parsed.highlights, followUps: parsed.followUps };
}

const isFinal = aiAttempt >= 2; // one retry, then fall back to numbers-only
const accept = verdict.ok || isFinal;
const ai = verdict.ok ? { headline: verdict.headline, highlights: verdict.highlights, followUps: verdict.followUps } : null;

return [{
  json: {
    ...item,
    ai,
    aiAttempt,
    reason: verdict.reason,
    aiNote: ai ? 'AI summary validated' : `AI output rejected (${verdict.reason}); ${isFinal ? 'numbers-only report sent' : 'retrying once'}`,
    accept,
  },
}];
