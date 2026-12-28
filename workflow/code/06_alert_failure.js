// DayWrap — turn an HTTP Request error item into an alert message (section 8).
// 401 → "check the token". Anything else → status + message from the API. Sent via the normal channel.
const NL = String.fromCharCode(10);
const items = $input.all();
const first = items[0].json;
const err = first.error ?? {};
const status = err.statusCode ?? err.code ?? first.statusCode ?? 'unknown';
const isAuth = String(status) === '401' || err.description?.includes('401');
const what = isAuth
  ? 'Insightful returned 401 Unauthorized. Check the API token in the "Insightful API token" credential.'
  : `Insightful request failed (${status}). ${err.description ?? err.message ?? ''}`.trim();

// The error item carries none of the Config fields (channel, recipient, sender): take them from Config.
const cfg = $('Config').first().json;
return [{ json: { ...cfg, ...first, report: `DayWrap alert${NL}${NL}${what}`, alert: true } }];
