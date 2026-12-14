import { pool, preview } from '../src/server/core'
import { notifyOperator } from '../src/server/ops-mail'
import { collectWorkerHealth, type WorkerReport } from '../src/server/worker-health'

// Explicit one-shot operation. Never scheduled by the application. An unknown
// SMTP outcome is never retried in-process or recorded as a delivered email.
let report: WorkerReport
try {
  report = await collectWorkerHealth()
} catch {
  report = {
    observedAt: new Date().toISOString(),
    status: 'critical',
    metrics: {},
    alerts: [{ code: 'MONITOR_UNAVAILABLE', severity: 'critical', value: 0, threshold: 1 }],
  }
} finally {
  await pool.end()
}
const mail =
  !preview && process.argv[2] === '--notify' ? await notifyOperator(report, process.env) : 'disabled'
console.log(
  JSON.stringify({ status: report.status, mail, observedAt: report.observedAt, alerts: report.alerts })
)
process.exitCode =
  mail === 'misconfigured' || mail === 'uncertain'
    ? 3
    : report.status === 'ok'
      ? 0
      : report.status === 'critical'
        ? 2
        : 1
