// Include the backend dependencies for this platform, using npm's resolved tree.
// The frontend is independently traced by Next's standalone build.
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
const root = process.cwd(),
  target = process.argv[2]
if (!target || !existsSync('.next/standalone/server.js'))
  throw new Error('Run a standalone build and provide a destination')
const seen = new Set()
const copy = (from, to = from) => cpSync(from, join(target, to), { recursive: true, dereference: false })
function include(name, parent = '', optional = false) {
  let dir = parent
  let p = join(dir, 'node_modules', name)
  while (!existsSync(join(p, 'package.json'))) {
    if (!dir) {
      if (optional) return
      throw Error('Missing runtime dependency ' + name)
    }
    dir = dirname(dir)
    if (dir === '.') dir = ''
    p = join(dir, 'node_modules', name)
  }
  if (seen.has(p)) return
  seen.add(p)
  const info = JSON.parse(readFileSync(join(p, 'package.json'), 'utf8'))
  copy(p)
  for (const d of Object.keys(info.dependencies || {})) include(d, p, !!info.optionalDependencies?.[d])
  for (const d of Object.keys(info.optionalDependencies || {})) include(d, p, true)
  for (const d of Object.keys(info.peerDependencies || {})) include(d, p, true)
}
mkdirSync(target, { recursive: true })
for (const pkg of [
  'pg',
  'zod',
  'dotenv',
  'fastify',
  'tsx',
  'ipaddr.js',
  'svix',
  'nodemailer',
  'pdf-parse',
  '@aws-sdk/client-s3',
  'papaparse',
  'qrcode',
  'sanitize-html',
  'htmlparser2',
])
  include(pkg)
for (const file of ['package.json', 'tsconfig.json', 'scripts', 'src/shared', 'src/server', 'migrations'])
  copy(file)
copy('.next/standalone', 'web')
copy('.next/static', 'web/.next/static')
if (existsSync('public')) copy('public', 'web/public')
console.log('Packaged', seen.size, 'backend modules plus standalone Next.js')
