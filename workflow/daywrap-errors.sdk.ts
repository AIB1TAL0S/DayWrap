import { workflow, node, trigger, expr, newCredential } from '@n8n/workflow-sdk';

// Fires when any workflow that names this one as its Error Workflow fails.
// Error Trigger output shape: { execution: { id, url, error, lastNodeExecuted, workflow: { id, name } } }.
const errorTrigger = trigger({
  type: 'n8n-nodes-base.errorTrigger',
  version: 1,
  config: { name: 'Error Trigger' },
  output: [{ execution: { id: 'ex', url: 'http://localhost:5678/execution/ex', error: { message: 'node failed' }, lastNodeExecuted: 'Send Email', workflow: { id: 'wf', name: 'DayWrap Report' } } }]
});

// Email only: no Slack workspace is configured. Settings live here, not in $env (blocked on this instance).
const describeError = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Describe Error',
    executeOnce: true,
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: 'const CHANNEL = "email";\nconst RECIPIENT = "you@example.com";\nconst SENDER = "sender@example.com";\nconst NL = String.fromCharCode(10);\nconst ex = $input.first().json.execution ?? {};\nconst msg = ex.error?.message ?? "unknown error";\nconst failed = ex.lastNodeExecuted ?? "unknown node";\nconst wf = ex.workflow?.name ?? ex.workflow?.id ?? "workflow";\nconst url = ex.url ?? "";\nconst lines = ["DayWrap error alert", "", `Workflow: ${wf}`, `Failed node: ${failed}`, `Error: ${msg}`];\nif (url) lines.push("", `Execution: ${url}`);\nreturn [{ json: { workflow: wf, recipient: RECIPIENT, sender: SENDER, text: lines.join(NL) } }];'
    }
  },
  output: [{ workflow: 'DayWrap Report', recipient: 'you@example.com', sender: 'sender@example.com', text: 'DayWrap error alert' }]
});

// Brevo HTTP API (credential: Brevo API key). Sender must be a Brevo-verified address.
const sendEmail = node({
  type: 'n8n-nodes-base.sendInBlue',
  version: 1,
  config: {
    name: 'Send Error Email',
    parameters: {
      resource: 'email',
      operation: 'send',
      sendHTML: false,
      sender: expr('{{ $json.sender }}'),
      receipients: expr('{{ $json.recipient }}'),
      subject: expr('{{ "DayWrap failed: " + $json.workflow }}'),
      textContent: expr('{{ $json.text }}')
    },
    credentials: { sendInBlueApi: newCredential('Brevo API') },
    onError: 'stopWorkflow'
  },
  output: [{ messageId: 'sent' }]
});





export default workflow('daywrap-errors', 'DayWrap Errors')
  .add(errorTrigger.to(describeError))
  .add(describeError.to(sendEmail));
