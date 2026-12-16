import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildAPI } from '../src/server/api'
import { instagramHook } from '../src/server/instagram-meta'
import { pool } from '../src/server/core'

test('a burst of Instagram callbacks does not use up the limit for people, and login limits follow the trusted address', async () => {
  const prior = { proxy: process.env.TRUST_PROXY, header: process.env.TRUSTED_IP_HEADER, render: process.env.RENDER }
  process.env.TRUST_PROXY = '1'
  delete process.env.TRUSTED_IP_HEADER
  process.env.RENDER = 'true'
  const app = await buildAPI({ realtime: false })
  try {
    const hit = (url: string, headers: Record<string, string> = {}) =>
      app.inject({ method: 'POST', url, payload: {}, headers })
    const callbacks = await Promise.all(Array.from({ length: 900 }, () => hit(instagramHook)))
    assert(callbacks.every((r) => r.statusCode === 403))
    assert.notEqual((await hit('/api/v1/contacts/list')).statusCode, 429)
    const login = (real: string, edge: string) =>
      hit('/api/v1/auth/login', { 'x-real-ip': real, 'cf-connecting-ip': edge })
    for (let i = 0; i < 15; i++) assert.notEqual((await login('10.0.0.' + i, '203.0.113.5')).statusCode, 429)
    assert.equal((await login('10.0.0.99', '203.0.113.5')).statusCode, 429)
    assert.notEqual((await login('10.0.0.99', '203.0.113.6')).statusCode, 429)
  } finally {
    await app.close()
    for (const [k, v] of [['TRUST_PROXY', prior.proxy], ['TRUSTED_IP_HEADER', prior.header], ['RENDER', prior.render]] as const)
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    await pool.end()
  }
})
