import { readFileSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'

const srcDir = new URL('../src/', import.meta.url)

/** A source file holds one concern and is read whole; past this many characters it is split. */
const LIMIT = 20_000

/** Files over the limit, each with the work that splits it. An entry whose file is within the limit fails: the list only shrinks. */
const over: Readonly<Record<string, string>> = {
  'bundle.ts': 'split in W12 item 38',
}

const sizes = new Map(
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(path => path.endsWith('.ts') && !path.split('/').some(part => part.startsWith('.')))
    .map(path => [path, readFileSync(new URL(path, srcDir), 'utf8').length] as const),
)

test('no source file passes the size limit, but the ones listed', () => {
  const tooLarge = [...sizes]
    .filter(([path, size]) => size > LIMIT && !Object.hasOwn(over, path))
    .map(([path, size]) => `${path}: ${size} characters`)
  expect(tooLarge).toEqual([])
})

test('every file listed as over the limit still is', () => {
  const stale = Object.keys(over).filter(path => (sizes.get(path) ?? 0) <= LIMIT)
  expect(stale).toEqual([])
})
