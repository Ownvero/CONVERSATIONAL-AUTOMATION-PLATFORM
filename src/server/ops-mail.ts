import nodemailer from 'nodemailer'
import { z } from 'zod'
import type { WorkerReport } from './worker-health'

// Installation-only configuration. No tenant can choose recipients, headers,
// message content, relay, or TLS settings. Queue failures must not disclose PII.
const address = z.email().max(254)
const config = z.object({
  SMTP_HOST: z.string().regex(/^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SMTP_USER: z.string().trim().min(1).max(512),
  SMTP_PASSWORD: z.string().min(1).max(4096),
  SMTP_FROM: address,
  SMTP_TO: address,
  SMTP_CA: z.string().max(65536).optional(),
})
export type MailState = 'quiet' | 'misconfigured' | 'accepted' | 'uncertain' | 'disabled'
export async function notifyOperator(report: WorkerReport, env: Record<string, string | undefined>): Promise<MailState> {
  if (env.PREVIEW === 'true' || process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1') return 'disabled'
  if (report.status === 'ok') return 'quiet'
  const parsed = config.safeParse(env)
  if (!parsed.success) return 'misconfigured'
  const c = parsed.data
  const transport = nodemailer.createTransport({
    host: c.SMTP_HOST,
    port: c.SMTP_PORT,
    secure: c.SMTP_PORT === 465,
    requireTLS: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, ...(c.SMTP_CA ? { ca: c.SMTP_CA } : {}) },
    auth: { user: c.SMTP_USER, pass: c.SMTP_PASSWORD },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
  })
  try {
    const lines = report.alerts
      .filter((a) => /^[A-Z_]{2,48}$/.test(a.code) && Number.isFinite(a.value))
      .map((a) => a.code + ' ' + a.value)
    const result = await transport.sendMail({
      from: c.SMTP_FROM,
      to: c.SMTP_TO,
      subject: report.status === 'critical' ? 'Ownvero Chat worker needs attention' : 'Ownvero Chat worker warning',
      text: [
        'Worker health check',
        new Date().toISOString(),
        ...lines,
        'Review the local operations report before resuming jobs.',
      ].join('\n'),
    })
    return result.accepted.length === 1 ? 'accepted' : 'uncertain'
  } catch {
    return 'uncertain'
  } finally {
    transport.close()
  }
}
