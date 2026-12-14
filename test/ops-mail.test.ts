import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { createSecureContext, TLSSocket } from 'node:tls'
import { once } from 'node:events'
import { notifyOperator } from '../src/server/ops-mail'
import { workerReport } from '../src/server/worker-health'

const alert = workerReport(new Date().toISOString(), { dead: 1, heartbeatSeconds: 4 })
test('operator mail refuses missing configuration, malformed addresses, healthy and preview environments', async () => {
  assert.equal(await notifyOperator(alert, {}), 'misconfigured')
  assert.equal(await notifyOperator({ ...alert, status: 'ok' }, {}), 'quiet')
  assert.equal(await notifyOperator(alert, { PREVIEW: 'true' }), 'disabled')
  assert.equal(
    await notifyOperator(alert, {
      SMTP_HOST: 'example.test',
      SMTP_FROM: 'a@example.test',
      SMTP_TO: 'b@example.test\r\nBcc: c@example.test',
      SMTP_USER: 'operator',
      SMTP_PASSWORD: 'disabled',
    }),
    'misconfigured'
  )
})
test('loopback SMTP requires TLS before authentication, redacts payloads and never retries ambiguous DATA', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ownvero-smtp-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const key = join(dir, 'key'),
    cert = join(dir, 'cert')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'ignore' }
  )
  const ca = readFileSync(cert, 'utf8'),
    secureContext = createSecureContext({ cert: ca, key: readFileSync(key) })
  let connections = 0,
    credentialsBeforeTLS = 0,
    received = '',
    drop = false
  const server = createServer((socket) => {
    connections++
    socket.on('error', () => {})
    socket.write('220 localhost fixture\r\n')
    function handle(s: typeof socket, tls: boolean) {
      let pending = '',
        data = false
      function respond(chunk: Buffer) {
        pending += chunk.toString()
        while (pending.includes('\r\n')) {
          const idx = pending.indexOf('\r\n'),
            line = pending.slice(0, idx)
          pending = pending.slice(idx + 2)
          if (data) {
            if (line !== '.') {
              received += line + '\n'
              continue
            }
            data = false
            if (drop) {
              s.destroy()
              return
            }
            s.write('250 received\r\n')
          } else if (line.startsWith('EHLO'))
            s.write(tls ? '250-localhost\r\n250 AUTH PLAIN\r\n' : '250-localhost\r\n250 STARTTLS\r\n')
          else if (line === 'STARTTLS') {
            s.removeListener('data', respond)
            s.write('220 ready\r\n')
            const secure = new TLSSocket(s, { isServer: true, secureContext })
            secure.on('error', () => {})
            handle(secure, true)
            return
          } else if (line.startsWith('AUTH')) {
            if (!tls) credentialsBeforeTLS++
            s.write('235 authenticated\r\n')
          } else if (line === 'DATA') {
            data = true
            s.write('354 proceed\r\n')
          } else if (line === 'QUIT') s.end('221 bye\r\n')
          else s.write('250 ok\r\n')
        }
      }
      s.on('data', respond)
    }
    handle(socket, false)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  const env = {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(address.port),
    SMTP_USER: 'ops',
    SMTP_PASSWORD: 'dummy-secret',
    SMTP_CA: ca,
    SMTP_FROM: 'a@example.test',
    SMTP_TO: 'b@example.test',
  }
  assert.equal(await notifyOperator(alert, env), 'accepted')
  assert.match(received, /DEAD_LETTER 1/)
  assert.doesNotMatch(received, /dummy-secret/)
  drop = true
  assert.equal(await notifyOperator(alert, env), 'uncertain')
  assert.equal(connections, 2)
  assert.equal(credentialsBeforeTLS, 0)
})
