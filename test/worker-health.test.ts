import test from 'node:test'
import assert from 'node:assert/strict'
import { workerReport } from '../src/server/worker-health'

test('worker alert thresholds handle missing heartbeats, backlog, retry and stalled leases', () => {
  const snapshot = (metrics: Record<string, number | null>) =>
    workerReport('2026-12-14T00:00:00.000Z', metrics)
  assert.equal(snapshot({ heartbeatSeconds: null }).alerts[0].code, 'WORKER_MISSING')
  assert.equal(snapshot({ heartbeatSeconds: 0, ready: 999, oldestReadySeconds: 59 }).status, 'ok')
  assert.equal(snapshot({ heartbeatSeconds: 90 }).alerts[0].code, 'WORKER_STALE')
  const delayed = snapshot({ heartbeatSeconds: 30, ready: 1000, expired: 1, oldestReadySeconds: 60 })
  assert.equal(delayed.status, 'warning')
  assert.deepEqual(
    delayed.alerts.map((a) => a.code),
    ['QUEUE_DELAYED', 'QUEUE_PRESSURE', 'LEASE_EXPIRED']
  )
  const stalled = snapshot({
    heartbeatSeconds: 0,
    oldestReadySeconds: 300,
    dead: 1,
    uncertainMessages: 1,
    unreviewedRequests: 1,
  })
  assert.equal(stalled.status, 'critical')
  assert.deepEqual(
    stalled.alerts.map((a) => a.code),
    ['QUEUE_STALLED', 'DEAD_LETTER', 'DELIVERY_UNCERTAIN', 'HTTP_UNCERTAIN']
  )
})
