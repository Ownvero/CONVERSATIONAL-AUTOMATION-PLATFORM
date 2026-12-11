// Build a disposable PostgreSQL image from the ordinary migrations and sample generator.
// Never connect this build to a live cluster or inherit application secrets.
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 3 })
await server.start()
try {
  const env = {
    PATH: process.env.PATH,
    APP_ORIGIN: 'https://demo.invalid',
    PREVIEW: 'true',
    MASTER_KEY: randomBytes(32).toString('hex'),
    DATABASE_URL: 'postgresql://postgres@' + server.getServerConn() + '/postgres',
    DOTENV_CONFIG_PATH: '/dev/null',
  }
  for (const file of ['scripts/migrate.ts', 'scripts/setup.ts']) {
    await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['--import', 'tsx', file], { env, stdio: 'inherit' })
      p.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('Build failed in ' + file))))
      p.once('error', reject)
    })
  }
  const info = (
    await db.query(
      "select (select count(*) from workspaces) total, (select count(*) from workspaces where demo) demos, (select count(*) from contacts) contacts, (select count(*) from flows) flows, (select count(*) from connections where secret <> '') secrets"
    )
  ).rows[0]
  if (+info.total !== 1 || +info.demos !== 1 || !+info.contacts || +info.secrets || !+info.flows)
    throw Error('Invalid demo data')
  console.log('Synthetic database', info)
  const dump = await db.dumpDataDir('gzip')
  await writeFile('deploy/vercel/sample.tar.gz', new Uint8Array(await dump.arrayBuffer()))
} finally {
  await server.stop()
  await db.close()
}
