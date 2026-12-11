import type { NextRequest } from 'next/server'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
async function proxy(req: NextRequest) {
  if (process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1') {
    const { hostedRequest } = await import('@/server/hosted')
    return hostedRequest(req)
  }
  const base = process.env.INTERNAL_API || 'http://127.0.0.1:3101'
  const url = new URL(req.url)
  const target = new URL(base)
  target.pathname = url.pathname
  target.search = url.search
  const headers = new Headers(req.headers)
  for (const k of [
    'host',
    'content-length',
    'connection',
    'transfer-encoding',
    'accept-encoding',
    'x-forwarded-for',
    'x-real-ip',
    'forwarded',
    'x-forwarded-host',
    'x-forwarded-proto',
  ])
    headers.delete(k)
  headers.set('accept-encoding', 'identity')
  if (process.env.TRUST_PROXY === '1') headers.set('x-real-ip', req.headers.get('x-real-ip') || '')
  try {
    const response = await fetch(target, {
      headers,
      method: req.method,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body,
      duplex: 'half',
      redirect: 'manual',
      cache: 'no-store',
      signal: req.signal,
    } as RequestInit)
    const h = new Headers(response.headers)
    for (const k of ['connection', 'transfer-encoding', 'keep-alive', 'content-encoding', 'content-length'])
      h.delete(k)
    return new Response(response.body, { status: response.status, headers: h })
  } catch {
    return Response.json({ error: 'API temporarily unavailable.' }, { status: 503 })
  }
}
export { proxy as GET, proxy as POST, proxy as OPTIONS, proxy as HEAD }
