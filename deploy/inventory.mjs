// Run after npm ci from the project root. Include this inventory alongside
// the image SBOMs. Missing notice files require human review before resale.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
const dest = process.argv[2]
if (!dest) throw new Error('Supply an output directory')
mkdirSync(dest, { recursive: true })
const ledger = ['package,version,declared_license,development,optional,notice_files,path']
const notices = []
let count = 0
const quote = (value) => '"' + String(value).replaceAll('"', '""') + '"'
for (const [dir, dep] of Object.entries(JSON.parse(readFileSync('package-lock.json')).packages)) {
  if (!dir) continue
  const folder = resolve(dir)
  if (!folder.startsWith(resolve('node_modules') + '/')) throw new Error('Unexpected package path')
  const pkg = dir.split('node_modules/').pop()
  const label = pkg + '@' + dep.version
  const files = existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true })
        .filter(
          (f) =>
            f.isFile() &&
            /^(?:licen[cs]e|notice|copying|copyright|third[-_ ]party[-_ ]notices)([._-].*)?$/i.test(f.name)
        )
        .map((f) => f.name)
        .sort()
    : []
  ledger.push(
    [pkg, dep.version, dep.license || 'NOASSERTION', !!dep.dev, !!dep.optional, files.join(' '), dir]
      .map(quote)
      .join(',')
  )
  for (const name of files) {
    notices.push('=== ' + label + ' / ' + name + ' ===\n\n' + readFileSync(join(folder, name), 'utf8'))
    count++
  }
}
writeFileSync(join(dest, 'npm-licences.csv'), ledger.join('\n') + '\n')
writeFileSync(join(dest, 'npm-notices.txt'), notices.join('\n\n') + '\n')
console.log(ledger.length - 1, 'packages in lockfile and', count, 'installed notice files')
