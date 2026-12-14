/**
 * Local regression sensitivity checks. No checkout edits, network listeners,
 * application credentials, remote database or mutation of the database schema.
 */
import 'dotenv/config'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const database = process.env.DATABASE_URL
const name = process.env.SECURITY_TEST_DATABASE
function local() {
  try {
    const u = new URL(database)
    return (
      ['postgres:', 'postgresql:'].includes(u.protocol) &&
      ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname) &&
      !u.search &&
      !u.hash &&
      /^[a-zA-Z0-9_]+$/.test(name || '') &&
      u.pathname === '/' + name
    )
  } catch {
    return false
  }
}
if (!local())
  throw Error(
    'Set SECURITY_TEST_DATABASE to the exact disposable database name and DATABASE_URL to its loopback PostgreSQL URL without query parameters.'
  )

// Each replacement is literal and must match exactly once. Changes are confined
// to fresh copies used only by the matching synthetic test, never a running app.
const changes = [
  ['review-totp-login', 'TOTP_LOGIN', 'auth', 'mfa_login_step<$2', 'mfa_login_step<=$2'],
  ['review-recovery', 'RECOVERY', 'auth', 'mfa_recovery_step<$3', 'mfa_recovery_step<=$3'],
  ['review-reset', 'RESET', 'auth', 'a.role_changed_at<=r.created_at', 'a.role_changed_at<=now()'],
  [
    'review-key-lifetime',
    'KEY_LIFETIME',
    'integrations',
    'input.expiresInDays ?? 90',
    'input.expiresInDays ?? 91',
  ],
  [
    'review-role-key',
    'ROLE_KEY',
    'auth',
    'delete from api_keys where user_id=$1',
    'delete from api_keys where user_id=$1 and false',
  ],
  [
    'review-approval',
    'APPROVAL',
    'auth',
    "where approved_by=$1 and status='queued'",
    "where approved_by=$1 and status='queued' and false",
  ],
  [
    'review-approval',
    'CAMPAIGN',
    'auth',
    "where approved_by=$1 and status in ('scheduled','running')",
    "where approved_by=$1 and status in ('scheduled','running') and false",
  ],
  ['review-note-privacy', 'NOTE_PRIVACY', 'crm-contacts', 'portable || c.apiKey', 'portable && c.apiKey'],
  [
    'review-download',
    'MEDIA_EXPIRY',
    'inbox-files',
    'token.expires > Date.now()',
    'token.expires > Date.now()-120000',
  ],
  ['review-download', 'MEDIA_WORKSPACE', 'inbox-files', 'token.wid !== wid', '!token.wid'],
  [
    'review-isolation',
    'CONTEXT',
    'auth',
    'workspace !== undefined && workspace !== ident.workspace_id',
    'workspace === null && workspace !== ident.workspace_id',
  ],
  [
    'review-isolation',
    'EXPORT',
    'crm-contacts',
    "'contacts/export': {\n    role: 'admin'",
    "'contacts/export': {\n    role: 'viewer'",
  ],
]

const base = join(root, 'test-results')
await mkdir(base, { recursive: true })
const temp = await mkdtemp(join(base, 'security-review-'))
try {
  for (const dir of [
    'src/server',
    'src/shared',
    'test/support.ts',
    'test/security-review.integration.ts',
    'package.json',
    'tsconfig.json',
  ]) {
    await cp(join(root, dir), join(temp, dir), { recursive: true })
  }
  const run = (pattern) =>
    spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--test',
        '--test-reporter=spec',
        ...(pattern ? ['--test-name-pattern=^' + pattern + ' '] : []),
        'test/security-review.integration.ts',
      ],
      {
        cwd: temp,
        timeout: 120000,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          DATABASE_URL: database,
          MASTER_KEY: randomBytes(32).toString('hex'),
          APP_ORIGIN: 'http://127.0.0.1:3000',
          PREVIEW: 'false',
          NODE_ENV: 'test',
          NO_COLOR: '1',
          TSX_DISABLE_CACHE: '1',
        },
      }
    )
  const baseline = run()
  if (baseline.status !== 0 || !baseline.stdout.includes('pass 9') || !baseline.stdout.includes('fail 0'))
    throw Error(
      'Baseline did not pass. Run test/security-review.integration.ts on the migrated disposable database.'
    )
  console.log('Baseline passed on all 9 local cases')
  for (const [test, marker, module, source, mutation] of changes) {
    const file = join(temp, 'src/server/' + module + '.ts')
    const original = await readFile(file, 'utf8')
    if (original.split(source).length !== 2) throw Error('Expected one mutation site for ' + marker)
    await writeFile(
      file,
      original.replace(source, () => mutation)
    )
    const result = run(test)
    await writeFile(file, original)
    if (
      result.status !== 1 ||
      !result.stdout.includes('AssertionError [ERR_ASSERTION]: REVIEW_' + marker) ||
      !result.stdout.includes('fail 1')
    )
      throw Error('Test did not reject exactly the intended change for ' + marker)
    console.log('Rejected expected mutation', marker)
  }
  console.log('Detected all', changes.length, 'changes')
} finally {
  await rm(temp, { recursive: true, force: true })
}
