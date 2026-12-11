import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import ipaddr from 'ipaddr.js'
import { fail } from './core'
export function publicAddress(address: string) {
  try {
    const a = ipaddr.process(address)
    return a.range() === 'unicast' && !(a.kind() === 'ipv6' && !a.match(ipaddr.parse('2000::') as any, 3))
  } catch {
    return false
  }
}
export function secureURL(s: string) {
  let u: URL
  try {
    u = new URL(s)
  } catch {
    fail('Enter a valid HTTPS URL.')
  }
  if (
    s.length > 4096 ||
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    u.hash ||
    !u.hostname.includes('.') ||
    /\.(localhost|internal|local|test|invalid)\.?$/i.test(u.hostname) ||
    ipaddr.isValid(u.hostname)
  )
    fail('Use a public HTTPS domain on port 443.')
  return u
}
type Options = {
  method?: string
  headers?: Record<string, string>
  body?: string
  limit?: number
  timeout?: number
}
export async function safeFetch(
  url: string,
  opts: Options = {}
): Promise<{ status: number; body: string; bytes: Buffer; headers: Record<string, any> }> {
  const u = secureURL(url)
  const addrs = await lookup(u.hostname, { all: true, verbatim: false })
  if (!addrs.length || addrs.some((a) => !publicAddress(a.address))) fail('This destination is restricted.')
  const { address, family } = addrs[0]
  const headers = opts.headers || {}
  if (
    Object.keys(headers).some((h) => /^(host|transfer-encoding|content-length|connection|proxy-.*)$/i.test(h))
  )
    fail('Restricted HTTP header.')
  return new Promise((resolve, reject) => {
    // Connect to the inspected address, preserving Host, SNI and certificate checks for the original name.
    const r = request(
      u,
      {
        method: opts.method || 'GET',
        headers,
        agent: false,
        family,
        lookup: (_h, _o, cb) => cb(null, address, family),
        signal: AbortSignal.timeout(Math.min(60000, opts.timeout ?? 10000)),
      },
      (res) => {
        const parts: Buffer[] = []
        let length = 0
        res.on('data', (chunk: Buffer) => {
          length += chunk.length
          if (length > (opts.limit ?? 1048576)) {
            res.destroy(new Error('Response too large'))
            return
          }
          parts.push(chunk)
        })
        res.on('error', reject)
        res.on('end', () => {
          const bytes = Buffer.concat(parts)
          resolve({ status: res.statusCode || 0, body: bytes.toString(), bytes, headers: res.headers })
        })
      }
    )
    r.on('error', reject)
    r.end(opts.body)
  })
}
