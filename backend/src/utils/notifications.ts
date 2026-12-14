import prisma from '../db';
import { getSettingsMap } from './settingsCache';
import { settingBool } from './settingsDefaults';
import { mayEmail, postWebhook } from './outbound';
import { indiaMinutes } from './indiaTime';
import { emailConfigured, sendEmail } from './email';

function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function isQuietHours(settings: Record<string, string>): boolean {
  if (!settingBool(settings, 'notif_quiet_hours', false)) return false;
  const start = parseTimeToMinutes(settings.notif_quiet_start || '22:00');
  const end = parseTimeToMinutes(settings.notif_quiet_end || '06:00');
  const mins = indiaMinutes(new Date());
  if (start <= end) {
    return mins >= start && mins < end;
  }
  return mins >= start || mins < end;
}

async function logEmailFailure(details: string) {
  console.warn(`[Notification] Email send failed: ${details}`);
  try {
    await prisma.auditLog.create({
      data: {
        actor: 'System',
        action: 'Notification Email Failed',
        target: 'Email',
        details,
        ipAddress: 'System',
      },
    });
  } catch {
    /* ignore audit failures */
  }
}

/**
 * Sends an alert email through Brevo or SMTP (see ./email). Soft-fails (logs + audit) when it cannot.
 */
export async function sendSmtpEmail(opts: { to: string; subject: string; text: string }): Promise<boolean> {
  if (!emailConfigured()) {
    await logEmailFailure('Email is not set up: set BREVO_API_KEY (or the SMTP_* settings) on the server');
    return false;
  }
  try {
    await sendEmail(opts);
    return true;
  } catch (err: any) {
    await logEmailFailure(err?.message || String(err));
    return false;
  }
}

/**
 * Dispatches alert to webhook and/or email when event is enabled and not in quiet hours.
 */
export async function sendWebhookNotification(eventKey: string, message: string) {
  try {
    const settings = await getSettingsMap();
    if (settings.notif_channel === 'none') return;
    if (isQuietHours(settings)) {
      console.log(`[Notification] Suppressed [${eventKey}] — quiet hours`);
      return;
    }
    if (settings[eventKey] === 'false') return;

    const channel = settings.notif_channel || 'webhook';
    const webhookUrl = (settings.notif_webhook_url || '').trim();

    if (channel === 'webhook' || channel === 'all') {
      if (!webhookUrl.startsWith('http')) {
        console.log(`[Notification] Skipping webhook — URL not configured`);
      } else {
        const payload = {
          text: `📢 *FAMS ALERT* 📢\n${message}`,
          content: `📢 **FAMS ALERT** 📢\n${message}`,
          username: 'FAMS Notifier',
          timestamp: new Date().toISOString(),
        };
        try {
          const status = await postWebhook(webhookUrl, JSON.stringify(payload));
          if (status < 200 || status >= 300) console.warn(`[Notification] Webhook failed: ${status}`);
        } catch (err) {
          console.warn(`[Notification] Webhook not sent: ${(err as Error).message}`);
        }
      }
    }

    if (channel === 'email' || channel === 'all') {
      const email = (settings.notif_email || '').trim();
      if (!email) {
        console.log(`[Notification] Skipping email — no recipients configured`);
      } else if (!mayEmail(email)) {
        console.warn('[Notification] Email limit reached for this company');
      } else if (!emailConfigured()) {
        await logEmailFailure('Email alerts are on but email is not set up: set BREVO_API_KEY (or the SMTP_* settings) on the server');
      } else {
        const plain = message.replace(/\*/g, '').replace(/`/g, '');
        await sendSmtpEmail({
          to: email,
          subject: `FAMS Alert: ${eventKey.replace(/^notif_/, '').replace(/_/g, ' ')}`,
          text: plain,
        });
      }
    }

    // SMS is deferred — log only if explicitly selected (legacy channel values)
    if (channel === 'sms') {
      console.log(`[Notification] SMS deferred — configure email or webhook instead`);
    }
  } catch (err) {
    console.error('[Notification Exception]', err);
  }
}

/** Log biometric access when bio_audit_access is enabled. */
export async function logBiometricAccess(actor: string, target: string, details: string, ip = 'System') {
  const settings = await getSettingsMap();
  if (!settingBool(settings, 'bio_audit_access', true)) return;
  await prisma.auditLog.create({
    data: { actor, action: 'Biometric Access', target, details, ipAddress: ip },
  });
}
