import { pool } from '../src/server/core'
import { collectWorkerHealth, type WorkerReport } from '../src/server/worker-health'

// One invocation per check. JSON on stdout, exit 0/1/2 for OK/warning/critical.
// Database or schema failures must never appear healthy. Never log credentials.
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
console.log(JSON.stringify(report))
process.exitCode = report.status === 'ok' ? 0 : report.status === 'warning' ? 1 : 2
