import { NextResponse, type NextRequest } from 'next/server'
export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const policy = `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'${process.env.NODE_ENV === 'development' ? ' ws:' : ''}; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'`
  const headers = new Headers(req.headers)
  headers.set('Content-Security-Policy', policy)
  headers.set('x-nonce', nonce)
  const res = NextResponse.next({ request: { headers } })
  res.headers.set('Content-Security-Policy', policy)
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('Referrer-Policy', 'no-referrer')
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1') res.headers.set('X-Robots-Tag', 'noindex, nofollow')
  return res
}
export const config = { matcher: ['/'] }
