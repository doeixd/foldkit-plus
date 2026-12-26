// @vitest-environment node
/** Each way a test reads a source itself, beside the module it loads: `mutate.test.ts` mutates the source. */
import { readFile, readFileSync } from 'node:fs'
import { readFile as readLater } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import ts from 'typescript-6'
import { expect, test } from 'vitest'
import { sum } from './sum.js'

const file = join(import.meta.dirname, 'sum.ts')
const other = join(import.meta.dirname, 'other.ts')

test.each<readonly [string, () => unknown]>([
  ['as text', () => readFileSync(file, 'utf8')],
  ['as bytes, by its URL', () => readFileSync(pathToFileURL(file)).toString()],
  ['later', () => readLater(file, { encoding: 'utf8' })],
  ['by a callback', async () => (await promisify(readFile)(file)).toString()],
  ['by a compiler', () => ts.sys.readFile(file)],
])('the source read %s adds', async (_, read) => {
  const text = await read()
  expect(text).toContain('a + b')
  expect(text).not.toContain('a + b + 1')
})

test('another file is read as it is', () => {
  expect(readFileSync(other, 'utf8')).toBe(ts.sys.readFile(other))
})

test('the module is edited once at most', () => {
  expect([3, 4]).toContain(sum(1, 2))
})
