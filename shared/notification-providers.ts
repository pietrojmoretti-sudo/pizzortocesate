import type { NotificationCapabilities } from './types';

export interface NotificationEnv {
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM_SMS?: string;
  TWILIO_FROM_WHATSAPP?: string;
  WHATSAPP_CLOUD_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_TEMPLATE_NAME?: string;
  WHATSAPP_TEMPLATE_LANG?: string;
  LAB_REPORT_EMAIL?: string;
}

export interface EmailSendResult {
  status: 'sent' | 'failed' | 'skipped';
  provider: 'resend' | 'brevo' | 'log';
  message_id: string | null;
  error: string | null;
}

export interface MessagingSendResult {
  channel: 'sms' | 'whatsapp';
  status: 'sent' | 'failed' | 'skipped';
  provider: 'twilio_sms' | 'twilio_whatsapp' | 'whatsapp_cloud' | 'log';
  recipient: string;
  message_id: string | null;
  error: string | null;
}

export function cleanNotificationEnvValue(value: string | undefined): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^x+$/i.test(trimmed)) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'placeholder' || lower === 'changeme' || lower.startsWith('your-')) {
    return '';
  }
  return trimmed;
}

export function getNotificationCapabilities(
  env: NotificationEnv,
  dbLabReportEmail?: string
): NotificationCapabilities {
  const email_provider = cleanNotificationEnvValue(env.RESEND_API_KEY)
    ? 'resend'
    : cleanNotificationEnvValue(env.BREVO_API_KEY)
    ? 'brevo'
    : 'none';

  const hasTwilioCreds = Boolean(
    cleanNotificationEnvValue(env.TWILIO_ACCOUNT_SID) &&
      cleanNotificationEnvValue(env.TWILIO_AUTH_TOKEN)
  );

  const sms_provider =
    hasTwilioCreds && Boolean(cleanNotificationEnvValue(env.TWILIO_FROM_SMS)) ? 'twilio' : 'none';

  const whatsapp_provider =
    hasTwilioCreds && Boolean(cleanNotificationEnvValue(env.TWILIO_FROM_WHATSAPP))
      ? 'twilio'
      : Boolean(
          cleanNotificationEnvValue(env.WHATSAPP_CLOUD_TOKEN) &&
            cleanNotificationEnvValue(env.WHATSAPP_PHONE_NUMBER_ID)
        )
      ? 'whatsapp_cloud'
      : 'none';

  const lab_report_email = (
    cleanNotificationEnvValue(dbLabReportEmail) || cleanNotificationEnvValue(env.LAB_REPORT_EMAIL)
  ).trim();

  return {
    email_provider,
    sms_provider,
    whatsapp_provider,
    lab_report_email,
  };
}

export function normalizeItalianPhone(raw: string): string {
  const cleaned = (raw || '').replace(/[\s\-().]/g, '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.startsWith('00')) return `+${cleaned.slice(2)}`;
  if (/^3\d{7,10}$/.test(cleaned) || /^0\d{5,10}$/.test(cleaned)) {
    return `+39${cleaned}`;
  }
  return `+${cleaned}`;
}

export async function sendRealEmail(
  env: NotificationEnv,
  params: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }
): Promise<EmailSendResult> {
  const recipients = (params.to || '')
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);

  if (recipients.length === 0) {
    return {
      status: 'skipped',
      provider: 'log',
      message_id: null,
      error: 'Nessun destinatario email specificato.',
    };
  }

  const from =
    cleanNotificationEnvValue(env.EMAIL_FROM) ||
    "Pizz'Orto Point <ordini@pizzortocesate.phoenixonline.it>";

  const resendKey = cleanNotificationEnvValue(env.RESEND_API_KEY);
  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: recipients,
          subject: params.subject,
          text: params.text,
          ...(params.html ? { html: params.html } : {}),
        }),
      });
      const data = (await res.json()) as { id?: string; message?: string; name?: string };
      if (!res.ok) {
        return {
          status: 'failed',
          provider: 'resend',
          message_id: null,
          error: data.message || `Resend HTTP ${res.status}`,
        };
      }
      return {
        status: 'sent',
        provider: 'resend',
        message_id: data.id || null,
        error: null,
      };
    } catch (err) {
      return {
        status: 'failed',
        provider: 'resend',
        message_id: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const brevoKey = cleanNotificationEnvValue(env.BREVO_API_KEY);
  if (brevoKey) {
    try {
      const senderMatch = from.match(/^(.*)<([^>]+)>$/);
      const sender = senderMatch
        ? { name: senderMatch[1].trim(), email: senderMatch[2].trim() }
        : { name: "Pizz'Orto Point", email: from };

      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          to: recipients.map((email) => ({ email })),
          subject: params.subject,
          textContent: params.text,
          ...(params.html ? { htmlContent: params.html } : {}),
        }),
      });
      const data = (await res.json()) as { messageId?: string; message?: string };
      if (!res.ok) {
        return {
          status: 'failed',
          provider: 'brevo',
          message_id: null,
          error: data.message || `Brevo HTTP ${res.status}`,
        };
      }
      return {
        status: 'sent',
        provider: 'brevo',
        message_id: data.messageId || null,
        error: null,
      };
    } catch (err) {
      return {
        status: 'failed',
        provider: 'brevo',
        message_id: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    status: 'skipped',
    provider: 'log',
    message_id: null,
    error: 'Provider email non configurato (RESEND_API_KEY / BREVO_API_KEY).',
  };
}

export async function sendRealSmsOrWhatsapp(
  env: NotificationEnv,
  params: {
    phone: string;
    text: string;
    orderCode?: string;
    pointName?: string;
  }
): Promise<MessagingSendResult[]> {
  const normalizedPhone = normalizeItalianPhone(params.phone);
  if (!normalizedPhone) {
    return [];
  }

  const results: MessagingSendResult[] = [];
  const twilioSid = cleanNotificationEnvValue(env.TWILIO_ACCOUNT_SID);
  const twilioToken = cleanNotificationEnvValue(env.TWILIO_AUTH_TOKEN);
  const twilioSmsFrom = cleanNotificationEnvValue(env.TWILIO_FROM_SMS);
  const twilioWaFrom = cleanNotificationEnvValue(env.TWILIO_FROM_WHATSAPP);

  const basicAuth =
    twilioSid && twilioToken ? btoa(`${twilioSid}:${twilioToken}`) : '';

  if (twilioSid && twilioToken && twilioSmsFrom) {
    try {
      const form = new URLSearchParams();
      form.set('To', normalizedPhone);
      form.set('From', twilioSmsFrom);
      form.set('Body', params.text);

      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        }
      );
      const data = (await res.json()) as { sid?: string; message?: string };
      results.push({
        channel: 'sms',
        status: res.ok ? 'sent' : 'failed',
        provider: 'twilio_sms',
        recipient: normalizedPhone,
        message_id: data.sid || null,
        error: res.ok ? null : data.message || `Twilio SMS HTTP ${res.status}`,
      });
    } catch (err) {
      results.push({
        channel: 'sms',
        status: 'failed',
        provider: 'twilio_sms',
        recipient: normalizedPhone,
        message_id: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (twilioSid && twilioToken && twilioWaFrom) {
    try {
      const fromWa = twilioWaFrom.startsWith('whatsapp:')
        ? twilioWaFrom
        : `whatsapp:${twilioWaFrom}`;
      const toWa = normalizedPhone.startsWith('whatsapp:')
        ? normalizedPhone
        : `whatsapp:${normalizedPhone}`;

      const form = new URLSearchParams();
      form.set('To', toWa);
      form.set('From', fromWa);
      form.set('Body', params.text);

      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        }
      );
      const data = (await res.json()) as { sid?: string; message?: string };
      results.push({
        channel: 'whatsapp',
        status: res.ok ? 'sent' : 'failed',
        provider: 'twilio_whatsapp',
        recipient: normalizedPhone,
        message_id: data.sid || null,
        error: res.ok ? null : data.message || `Twilio WhatsApp HTTP ${res.status}`,
      });
    } catch (err) {
      results.push({
        channel: 'whatsapp',
        status: 'failed',
        provider: 'twilio_whatsapp',
        recipient: normalizedPhone,
        message_id: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  } else {
    const waToken = cleanNotificationEnvValue(env.WHATSAPP_CLOUD_TOKEN);
    const waPhoneId = cleanNotificationEnvValue(env.WHATSAPP_PHONE_NUMBER_ID);
    if (waToken && waPhoneId) {
      try {
        const waDigits = normalizedPhone.replace(/^\+/, '');
        const templateName = cleanNotificationEnvValue(env.WHATSAPP_TEMPLATE_NAME);
        const templateLang = cleanNotificationEnvValue(env.WHATSAPP_TEMPLATE_LANG) || 'it';

        const payload = templateName
          ? {
              messaging_product: 'whatsapp',
              to: waDigits,
              type: 'template',
              template: {
                name: templateName,
                language: { code: templateLang },
                components: [
                  {
                    type: 'body',
                    parameters: [
                      { type: 'text', text: params.orderCode || '' },
                      { type: 'text', text: params.pointName || "Punto Pizz'Orto" },
                    ],
                  },
                ],
              },
            }
          : {
              messaging_product: 'whatsapp',
              to: waDigits,
              type: 'text',
              text: { body: params.text },
            };

        const res = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(waPhoneId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${waToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          }
        );
        const data = (await res.json()) as {
          messages?: Array<{ id?: string }>;
          error?: { message?: string };
        };
        results.push({
          channel: 'whatsapp',
          status: res.ok ? 'sent' : 'failed',
          provider: 'whatsapp_cloud',
          recipient: normalizedPhone,
          message_id: data.messages?.[0]?.id || null,
          error: res.ok ? null : data.error?.message || `WhatsApp Cloud HTTP ${res.status}`,
        });
      } catch (err) {
        results.push({
          channel: 'whatsapp',
          status: 'failed',
          provider: 'whatsapp_cloud',
          recipient: normalizedPhone,
          message_id: null,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  if (results.length === 0) {
    results.push({
      channel: 'sms',
      status: 'skipped',
      provider: 'log',
      recipient: normalizedPhone,
      message_id: null,
      error: 'Provider SMS/WhatsApp non configurato (TWILIO_* / WHATSAPP_CLOUD_*).',
    });
  }

  return results;
}
