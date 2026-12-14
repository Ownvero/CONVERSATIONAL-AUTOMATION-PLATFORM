import 'dotenv/config'
import { pool, seal, unseal, transaction } from '../src/server/core'

async function main() {
  if (!/^[0-9a-f]{64}$/i.test(process.env.MASTER_KEY || ''))
    throw new Error('Set new 64-hex-char MASTER_KEY before rotating keys.')
  if (!/^[0-9a-f]{64}$/i.test(process.env.MASTER_KEY_PREVIOUS || ''))
    throw new Error('Set old 64-hex-char MASTER_KEY_PREVIOUS before rotating keys.')
  if (process.env.MASTER_KEY!.toLowerCase() === process.env.MASTER_KEY_PREVIOUS!.toLowerCase())
    throw new Error('MASTER_KEY and MASTER_KEY_PREVIOUS must differ.')

  const counts: Record<string, number> = {}
  const targets: { table: string; pk: string; col: string }[] = [
    { table: 'connections', pk: 'id', col: 'secret' },
    { table: 'integrations', pk: 'id', col: 'secret' },
    { table: 'ai_gateways', pk: 'workspace_id', col: 'providers' },
    { table: 'inbox_files', pk: 'id', col: 'ciphertext' },
    { table: 'users', pk: 'id', col: 'mfa_secret' },
    { table: 'channel_oauth', pk: 'state', col: 'payload' },
  ]

  await transaction(async (db) => {
    for (const t of targets) {
      const { rows } = await db.query(
        `select ${t.pk} as k, ${t.col} as v from ${t.table} where ${t.col} is not null and ${t.col}<>''`
      )
      let rotated = 0
      for (const row of rows) {
        const plain = unseal(row.v)
        const next = seal(plain)
        await db.query(`update ${t.table} set ${t.col}=$1 where ${t.pk}=$2`, [next, row.k])
        rotated++
      }
      counts[`${t.table}.${t.col}`] = rotated
    }
  })

  // Verify every rotated value decrypts cleanly with MASTER_KEY alone.
  const prevBackup = process.env.MASTER_KEY_PREVIOUS
  delete process.env.MASTER_KEY_PREVIOUS
  try {
    for (const t of targets) {
      const { rows } = await pool.query(
        `select ${t.col} as v from ${t.table} where ${t.col} is not null and ${t.col}<>''`
      )
      for (const row of rows) unseal(row.v)
    }
  } finally {
    process.env.MASTER_KEY_PREVIOUS = prevBackup
  }

  console.log(JSON.stringify({ ok: true, rotated: counts }, null, 2))
}

main()
  .catch((err) => {
    console.error(err.message || err)
    process.exitCode = 1
  })
  .finally(() => pool.end())
