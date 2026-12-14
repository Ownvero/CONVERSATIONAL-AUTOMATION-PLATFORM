import { pool, tenant } from './core'

type Severity = 'warning' | 'critical'
export type WorkerAlert = {
  code: string
  severity: Severity
  value: number
  threshold: number
}
export type WorkerReport = {
  observedAt: string
  status: 'ok' | Severity
  alerts: WorkerAlert[]
  metrics: Record<string, number | null>
}

// Counts only. Do not include tenant identifiers, request bodies, provider
// responses, job payloads, or customer data in installation-level alerts.
export function workerReport(observedAt: string, metrics: WorkerReport['metrics']): WorkerReport {
  const alerts: WorkerAlert[] = []
  function check(code: string, name: string, threshold: number, severity: Severity) {
    const value = metrics[name]
    if (value != null && value >= threshold) alerts.push({ code, severity, value, threshold })
  }
  if (metrics.heartbeatSeconds == null)
    alerts.push({ code: 'WORKER_MISSING', severity: 'critical', value: 0, threshold: 1 })
  else check('WORKER_STALE', 'heartbeatSeconds', 90, 'critical')
  if ((metrics.oldestReadySeconds || 0) >= 300) check('QUEUE_STALLED', 'oldestReadySeconds', 300, 'critical')
  else check('QUEUE_DELAYED', 'oldestReadySeconds', 60, 'warning')
  check('QUEUE_PRESSURE', 'ready', 1000, 'warning')
  check('LEASE_EXPIRED', 'expired', 1, 'warning')
  check('DEAD_LETTER', 'dead', 1, 'critical')
  check('DELIVERY_UNCERTAIN', 'uncertainMessages', 1, 'critical')
  check('PUBLIC_REPLY_UNCERTAIN', 'uncertainPublicReplies', 1, 'critical')
  check('HTTP_UNCERTAIN', 'unreviewedRequests', 1, 'critical')
  check('REGISTRATION_UNCERTAIN', 'uncertainRegistrations', 1, 'critical')
  check('DELIVERY_FAILED', 'failedDeliveries15m', 1, 'warning')
  check('WORKFLOW_FAILED', 'failedWorkflows15m', 1, 'warning')
  const status = alerts.some((a) => a.severity === 'critical') ? 'critical' : alerts.length ? 'warning' : 'ok'
  return { observedAt, status, alerts, metrics }
}

async function workspaceTotals(wid: string) {
  return tenant(wid, async (c) => {
    const [totals] = await c.q<Record<string, number>>(
      `select
       (select count(*)::int from messages where workspace_id=$1 and status='uncertain') "uncertainMessages",
       (select count(*)::int from instagram_public where workspace_id=$1 and status='uncertain') "uncertainPublicReplies",
       (select count(*)::int from connections where workspace_id=$1 and config->>'registrationUncertain'='true') "uncertainRegistrations",
       (select count(*)::int from flow_dispatches d join flow_runs r on d.workspace_id=r.workspace_id and d.run_id=r.id
         where d.workspace_id=$1 and d.status in ('sending','uncertain') and d.outcome is null
         and r.status in ('failed','completed','cancelled')) "unreviewedRequests",
       count(*) filter(where topic='message.failed')::int "failedDeliveries15m",
       count(*) filter(where topic='flow.run' and payload->>'status'='failed')::int "failedWorkflows15m"
       from events where workspace_id=$1 and created_at>=now()-interval '15 minutes'
         and topic in ('message.failed','flow.run')`,
      [wid]
    )
    return totals
  })
}

export async function collectWorkerHealth(): Promise<WorkerReport> {
  // Runtime users can see claims and worker health directly. Use the same
  // tenant role as workers to count failures. Never disable PostgreSQL RLS.
  const {
    rows: [queue],
  } = await pool.query(
    `select now() as observed,
     (select greatest(0,floor(extract(epoch from now()-last_at)))::int from heartbeats where name='worker') "heartbeatSeconds",
     (select count(*)::int from jobs where status='dead') dead,
     count(*) filter(where status='pending')::int ready,
     count(*) filter(where status='working')::int expired,
     count(*) filter(where status='pending' and attempts>0)::int "retriesReady",
     coalesce(floor(extract(epoch from now()-min(due_at))),0)::int "oldestReadySeconds"
     from jobs where status in ('pending','working') and due_at<=now()`
  )
  const { observed, ...metrics } = queue
  const { rows } = await pool.query<{ id: string }>('select id from workspaces order by id')
  for (let i = 0; i < rows.length; i += 4) {
    const batch = await Promise.all(rows.slice(i, i + 4).map((row) => workspaceTotals(row.id)))
    for (const totals of batch)
      for (const [name, value] of Object.entries(totals)) metrics[name] = (metrics[name] || 0) + value
  }
  return workerReport(observed.toISOString(), metrics)
}
