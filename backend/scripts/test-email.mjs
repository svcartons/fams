// Email goes through Brevo's web API when BREVO_API_KEY is set (Render's free plan blocks SMTP).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseSender, brevoBody, sendEmail, emailConfigured } = require('../dist/utils/email.js');

for (const k of ['BREVO_API_KEY', 'SMTP_HOST', 'SMTP_FROM', 'SMTP_USER', 'EMAIL_FROM']) delete process.env[k];

// Sender in either form
assert.deepEqual(parseSender('FAMS <owner@example.com>'), { name: 'FAMS', email: 'owner@example.com' });
assert.deepEqual(parseSender('"S V Cartons" <a@b.in>'), { name: 'S V Cartons', email: 'a@b.in' });
assert.deepEqual(parseSender('<a@b.in>'), { email: 'a@b.in' });
assert.deepEqual(parseSender('  a@b.in '), { email: 'a@b.in' });

// Brevo's body: named sender, one recipient, plain text
assert.deepEqual(brevoBody({ to: ' me@x.in ', subject: 'S', text: 'T' }, 'FAMS <from@x.in>'), {
  sender: { name: 'FAMS', email: 'from@x.in' },
  to: [{ email: 'me@x.in' }],
  subject: 'S',
  textContent: 'T',
});
assert.equal(brevoBody({ to: 'me@x.in', subject: 'S', text: 'T' }, 'from@x.in').sender.name, 'FAMS');

// Nothing set: not configured, and sending says why
assert.equal(emailConfigured(), false);
await assert.rejects(sendEmail({ to: 'me@x.in', subject: 'S', text: 'T' }), /not set up/);

// With a Brevo key: one HTTPS request, key in the header, SMTP_FROM as the sender
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  return new Response('{"messageId":"1"}', { status: 201 });
};
process.env.BREVO_API_KEY = 'test-key';
process.env.SMTP_FROM = 'FAMS <from@x.in>';
process.env.SMTP_HOST = 'smtp.gmail.com'; // ignored once Brevo is set
assert.equal(emailConfigured(), true);
await sendEmail({ to: 'me@x.in', subject: 'Hello', text: 'Body' });
assert.equal(calls.length, 1);
assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
assert.equal(calls[0].init.method, 'POST');
assert.equal(calls[0].init.headers['api-key'], 'test-key');
assert.deepEqual(JSON.parse(calls[0].init.body).sender, { name: 'FAMS', email: 'from@x.in' });

// EMAIL_FROM wins over SMTP_FROM
process.env.EMAIL_FROM = 'alerts@x.in';
await sendEmail({ to: 'me@x.in', subject: 'Hello', text: 'Body' });
assert.equal(JSON.parse(calls[1].init.body).sender.email, 'alerts@x.in');

// A refusal is an error carrying Brevo's reason
globalThis.fetch = async () => new Response('{"message":"sender not valid"}', { status: 400 });
await assert.rejects(sendEmail({ to: 'me@x.in', subject: 'S', text: 'T' }), /Brevo refused the email \(400\).*sender not valid/);

// No sender at all: refused before any request
delete process.env.EMAIL_FROM;
delete process.env.SMTP_FROM;
let sent = false;
globalThis.fetch = async () => ((sent = true), new Response('', { status: 201 }));
await assert.rejects(sendEmail({ to: 'me@x.in', subject: 'S', text: 'T' }), /EMAIL_FROM/);
assert.equal(sent, false);

console.log('email: ok');
