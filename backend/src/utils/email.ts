/**
 * Sends one plain-text email. With BREVO_API_KEY set it goes through Brevo's web API,
 * over HTTPS: Render's free plan blocks the ports normal email (SMTP) uses.
 * Otherwise it uses the SMTP_* settings, as before.
 */
import nodemailer from 'nodemailer';

export type Email = { to: string; subject: string; text: string };

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 15_000;

export function emailConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY?.trim() || process.env.SMTP_HOST?.trim());
}

/** Reads "FAMS <you@gmail.com>" or "you@gmail.com" into its name and address. */
export function parseSender(value: string): { name?: string; email: string } {
  const named = /^\s*"?([^"<]*?)"?\s*<\s*([^>\s]+)\s*>\s*$/.exec(value);
  if (named) return named[1] ? { name: named[1], email: named[2] } : { email: named[2] };
  return { email: value.trim() };
}

const sender = () => (process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER || '').trim();

/** Brevo's request body for one email. Kept apart so it can be tested without sending. */
export function brevoBody(mail: Email, from = sender()) {
  return {
    sender: { name: 'FAMS', ...parseSender(from) },
    to: [{ email: mail.to.trim() }],
    subject: mail.subject,
    textContent: mail.text,
  };
}

/** Throws with the reason when the email was not accepted. */
export async function sendEmail(mail: Email): Promise<void> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (key) {
    const body = brevoBody(mail);
    if (!body.sender.email) throw new Error('Set EMAIL_FROM (or SMTP_FROM) to the sender you verified in Brevo');
    const res = await fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const reason = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`Brevo refused the email (${res.status}) ${reason}`.trim());
    }
    return;
  }

  const host = process.env.SMTP_HOST?.trim();
  if (!host) throw new Error('Email is not set up: set BREVO_API_KEY, or the SMTP_* settings');
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = process.env.SMTP_USER?.trim();
  await nodemailer
    .createTransport({
      host,
      port,
      secure: port === 465,
      auth: user ? { user, pass: process.env.SMTP_PASS } : undefined,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    })
    .sendMail({ from: sender() || 'noreply@fams.local', to: mail.to, subject: mail.subject, text: mail.text });
}
