/**
 * A kept proof is keyed by the prover's reader version (`PROVER` in
 * `src/prove/evidence.ts`), so a proof made before a change to what the
 * prover answers is not served after it. The version is set by hand; this
 * test holds it to the prover's source: the code of `src/prove.ts`,
 * `src/prove/` and `src/abstract/` (comments and layout left out) is hashed,
 * and the hash is recorded beside the version it was last bumped for.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PROVER } from '../src/prove/evidence.js'

const recorded = {
  version: 'prove@4',
  sources: 'a4b5b764d8bb075e68662d7bd0c804722053373e1ad654a71db7268997a6464d',
}

const src = fileURLToPath(new URL('../src', import.meta.url))

const filesUnder = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  )

/**
 * `text` without its comments, with each run of whitespace as one space.
 * Quoted and template text is kept as it is, so a `//` inside one is not a
 * comment; a regular expression is read as code, which only means a change
 * inside one past a quote may be missed, never that code is dropped.
 */
const codeOf = (text: string): string => {
  let out = ''
  let at = 0
  while (at < text.length) {
    const char = text[at]!
    const next = text[at + 1]
    if (char === '/' && next === '/') {
      const end = text.indexOf('\n', at)
      at = end === -1 ? text.length : end
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', at + 2)
      at = end === -1 ? text.length : end + 2
      out += ' '
    } else if (char === "'" || char === '"' || char === '`') {
      let end = at + 1
      while (end < text.length && text[end] !== char) end += text[end] === '\\' ? 2 : 1
      out += text.slice(at, end + 1)
      at = end + 1
    } else {
      out += char
      at += 1
    }
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** The hash of the prover's code, each file's text read by `read` (by its path under `src`). */
const sourcesHash = (
  read: (file: string) => string = file => readFileSync(join(src, file), 'utf8'),
): string => {
  const files = [
    join(src, 'prove.ts'),
    ...filesUnder(join(src, 'prove')),
    ...filesUnder(join(src, 'abstract')),
  ]
    .filter(file => file.endsWith('.ts'))
    .map(file => relative(src, file).replaceAll('\\', '/'))
    .sort()
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(file)
    hash.update('\0')
    hash.update(codeOf(read(file)))
    hash.update('\0')
  }
  return hash.digest('hex')
}

describe("the prover's reader version", () => {
  it('moves with every change to the code of the prover', () => {
    expect(
      PROVER.version.endsWith(`+${recorded.version}`),
      'PROVER.version is not the recorded version',
    ).toBe(true)
    expect(
      sourcesHash(),
      `The prover's code changed since ${recorded.version}. If the change can change what a proof answers or means (an encoding, a checker, the order of the tiers), bump the "prove@" part of PROVER.version in src/prove/evidence.ts, so proofs kept under the old version are not served, and record the new version here. Either way, record the new hash in "recorded.sources" in this file.`,
    ).toBe(recorded.sources)
  })

  it('reads code, not comments or layout', () => {
    expect(codeOf("a // b\nc /* d */ e  'f // g' `h /* i */`")).toBe("a c e 'f // g' `h /* i */`")
  })

  it('moves with a change to the code of any one module, checker or solver', () => {
    const disk = (file: string) => readFileSync(join(src, file), 'utf8')
    const edited = (target: string, edit: (text: string) => string) => (file: string) =>
      file === target ? edit(disk(file)) : disk(file)
    const before = sourcesHash()
    for (const target of ['prove/lowerTypes.ts', 'abstract/invariant.ts', 'prove.ts']) {
      expect(sourcesHash(edited(target, text => `${text}\nexport const x = 1\n`))).not.toBe(before)
      expect(sourcesHash(edited(target, text => `// a note\n${text}\n\n`))).toBe(before)
    }
  })
})
