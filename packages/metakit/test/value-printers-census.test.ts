/**
 * Rule 32's census of "print this without a secret" (#882): one marker, and
 * one module per question. A module that starts hiding secrets on its own,
 * with a marker of its own or a replacement of its own, is a second printer:
 * it fails here, and goes onto the funnel (`valueScrub.ts` with a Schema,
 * `valueJson.ts` without one) or into this table with the question it alone
 * answers.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const src = fileURLToPath(new URL('../src/', import.meta.url))

const sources = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap(item =>
    item.isDirectory()
      ? sources(join(dir, item.name))
      : item.name.endsWith('.ts')
        ? [join(dir, item.name)]
        : [],
  )

// Comments name the marker freely; only code that writes one counts.
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const files = sources(src).map(file => ({
  path: relative(src, file).replaceAll('\\', '/'),
  text: withoutComments(readFileSync(file, 'utf8')),
}))

/** Each module that replaces a runtime secret with a marker, and the question it alone answers. */
const replacers: Readonly<Record<string, string>> = {
  'valueJson.ts': 'print a value as JSON when no Schema is in scope (every printer ends here)',
  'guardExplainRedact.ts':
    'hide what a Schema calls secret, for an explanation and for a counterexample; and withhold what a guard derived from a secret',
}

const writesMarker = (text: string): boolean => /['"`]metakit\/Redacted['"`]/.test(text)
// A placeholder written as text in any of its spellings: `<redacted>`, `[Redacted]`, `(redacted)`.
const writesOtherMarker = (text: string): boolean =>
  /['"`][<[(]\s*redacted\s*[>\])]['"`]/i.test(text)
// The branch may open a block before it returns.
const replacesSecret = (text: string): boolean =>
  /isEffectRedacted\(\w+\)\)\s*\{?\s*return\s+(?:REDACTED_MARKER|marker\(\)|hidden\b|['"`])/.test(
    text,
  )

it('finds a second printer in code, and not in a comment (the census can fail)', () => {
  expect(writesMarker("const M = { _id: 'metakit/Redacted' }")).toBe(true)
  expect(writesOtherMarker("return '<redacted>'")).toBe(true)
  expect(writesOtherMarker("return { message: '[Redacted]' }")).toBe(true)
  expect(writesOtherMarker('const m = `(REDACTED)`')).toBe(true)
  expect(writesOtherMarker("const m = 'redacted fields are kept'")).toBe(false)
  expect(replacesSecret("if (isEffectRedacted(v)) return '***'")).toBe(true)
  expect(replacesSecret('if (isEffectRedacted(v)) return REDACTED_MARKER')).toBe(true)
  expect(replacesSecret('if (isEffectRedacted(v)) return hidden')).toBe(true)
  expect(replacesSecret("if (isEffectRedacted(err)) {\n    return '***'")).toBe(true)
  expect(replacesSecret('if (isEffectRedacted(err)) {\n    return { message: show(err) }')).toBe(
    false,
  )
  expect(
    writesMarker(withoutComments("/** writes { _id: 'metakit/Redacted' } */\nconst x = 1")),
  ).toBe(false)
})

it('writes the redaction marker in one module, and no other marker anywhere', () => {
  expect(files.filter(({ text }) => writesMarker(text)).map(f => f.path)).toEqual([
    'redactedMarker.ts',
  ])
  expect(files.filter(({ text }) => writesOtherMarker(text)).map(f => f.path)).toEqual([])
})

it('replaces a runtime secret only in the modules the census lists', () => {
  const found = files
    .filter(({ text }) => replacesSecret(text))
    .map(f => f.path)
    .sort()
  expect(found).toEqual(Object.keys(replacers).sort())
})
