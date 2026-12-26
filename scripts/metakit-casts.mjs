import fs from 'node:fs'
import path from 'node:path'
import { readFlags, takeArguments } from './flags.mjs'
const [root, listing] = takeArguments('metakit-casts', args =>
  readFlags(args, {}, { least: 1, most: 2 }),
).names
const walk = d =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .flatMap(e =>
      e.isDirectory()
        ? walk(path.join(d, e.name))
        : /\.tsx?$/.test(e.name)
          ? [path.join(d, e.name)]
          : [],
    )
// blank out comments and strings, preserving newlines/positions
function clean(s) {
  let out = '',
    i = 0,
    n = s.length
  while (i < n) {
    const c = s[i],
      d = s[i + 1]
    if (c === '/' && d === '/') {
      while (i < n && s[i] !== '\n') {
        out += ' '
        i++
      }
      continue
    }
    if (c === '/' && d === '*') {
      out += '  '
      i += 2
      while (i < n && !(s[i] === '*' && s[i + 1] === '/')) {
        out += s[i] === '\n' ? '\n' : ' '
        i++
      }
      out += '  '
      i += 2
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c
      out += q
      i++
      while (i < n && s[i] !== q) {
        if (s[i] === '\\') {
          out += '  '
          i += 2
          continue
        }
        out += s[i] === '\n' ? '\n' : '_'
        i++
      }
      out += q
      i++
      continue
    }
    out += c
    i++
  }
  return out
}
const res = { casts: 0, uua: 0, never: 0, asany: 0, anyColon: 0, nn: 0 }
const perFile = []
const sites = []
for (const f of walk(root)) {
  let s = clean(fs.readFileSync(f, 'utf8'))
  // drop import/export rename statements
  s = s.replace(/\bimport\s+(type\s+)?[\s\S]*?\bfrom\s+[^;\n]*/g, m => m.replace(/[^\n]/g, ' '))
  s = s.replace(/\bexport\s+(type\s+)?(\*\s+as\s+\w+|\{[\s\S]*?\})\s*(from\s+[^;\n]*)?/g, m =>
    m.replace(/[^\n]/g, ' '),
  )
  s = s.replace(/\bimport\([^)]*\)/g, m => m.replace(/[^\n]/g, ' '))
  const lines = s.split('\n')
  let fc = 0
  lines.forEach((l, idx) => {
    const m = l.match(/\bas\s+(?!const\b)[\w({\[<'"`]/g)
    if (m) {
      fc += m.length
      res.casts += m.length
      sites.push([f, idx + 1, m.length])
    }
    res.uua += (l.match(/\bas\s+unknown\s+as\b/g) || []).length
    res.never += (l.match(/\bas\s+never\b/g) || []).length
    res.asany += (l.match(/\bas\s+any\b/g) || []).length
    res.anyColon += (l.match(/:\s*any\b/g) || []).length
    res.nn += (l.match(/[\w\])]!(?=[.)\[;])/g) || []).length
  })
  perFile.push([path.relative(root, f), fc])
}
perFile.sort((a, b) => b[1] - a[1])
console.log(
  JSON.stringify(res),
  'files with casts',
  perFile.filter(x => x[1]).length,
  'files',
  perFile.length,
)
console.log(
  perFile
    .slice(0, 15)
    .map(x => x.join(' '))
    .join('\n'),
)
if (listing !== undefined) fs.writeFileSync(listing, sites.map(x => x.join(':')).join('\n'))
