import 'dotenv/config'
import { pathToFileURL } from 'node:url'
import { pool, seal, unseal, transaction } from '../src/server/core'

// Run as the migration owner with writers stopped. Do not report success when
// RLS hides rows or attachment ciphertext still lives in an external bucket.
export async function rotateKeys() {
  const { MASTER_KEY: next, MASTER_KEY_PREVIOUS: prior } = process.env
  if (
    !next ||
    !prior ||
    ![next, prior].every((k) => /^[0-9a-f]{64}$/i.test(k)) ||
    next.toLowerCase() === prior.toLowerCase()
  )
    throw Error('Set distinct 64-hex MASTER_KEY and MASTER_KEY_PREVIOUS values.')
  const counts: Record<string, number> = {}
  function rotate(ciphertext: string) {
    const plain = unseal(ciphertext)
    const result = seal(plain)
    // Synchronous check, before commit, without falling back to the old key.
    delete process.env.MASTER_KEY_PREVIOUS
    try {
      if (unseal(result) !== plain) throw Error('Key verification failed')
    } finally {
      process.env.MASTER_KEY_PREVIOUS = prior
    }
    return result
  }
  await transaction(async (db) => {
    await db.query('set local row_security = off')
    if ((await db.query('select from inbox_files where object_key is not null limit 1')).rowCount)
      throw Error('Migrate external attachment ciphertext before rotating the database key.')
    const targets = [
      ['connections', 'id', 'secret'],
      ['integrations', 'id', 'secret'],
      ['inbox_files', 'id', 'ciphertext'],
      ['users', 'id', 'mfa_secret'],
      ['channel_oauth', 'id', 'payload'],
      ['channel_events', 'id', 'payload'],
      ['ai_gateways', 'workspace_id', 'providers'],
      ['sales_gateways', 'workspace_id', 'secret'],
      ['sales_orders', 'id', 'checkout'],
    ]
    if ((await db.query("select to_regclass('integration_handoffs') as t")).rows[0].t)
      targets.push(['integration_handoffs', 'id', 'ciphertext'])
    for (const [table, key, column] of targets) {
      let after: string | null = null,
        count = 0
      const json = column === 'providers'
      for (;;) {
        const result: { rows: { k: string; v: any }[] } = await db.query(
          `select ${key} k,${column} v from ${table} where ${column} is not null
          and ${column}<>'${json ? '[]' : ''}' and ($1::uuid is null or ${key}>$1)
          order by ${key} limit ${table === 'inbox_files' ? 4 : 64} for update`,
          [after]
        )
        if (!result.rows.length) break
        for (const { k, v } of result.rows) {
          const value = json
            ? JSON.stringify(
                v.map((p: Record<string, string>) => (p.secret ? { ...p, secret: rotate(p.secret) } : p))
              )
            : rotate(v)
          await db.query(`update ${table} set ${column}=$1 where ${key}=$2`, [value, k])
          count++
          after = k
        }
      }
      counts[table + '.' + column] = count
    }
  })
  return counts
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify({ ok: true, rotated: await rotateKeys() }))
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Rotation failed')
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
