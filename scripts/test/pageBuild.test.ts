// @vitest-environment node
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { measure, scratchIn } from './pageBuild.js'

const root = scratchIn('metakit', 'page-build-')
afterAll(() => rmSync(root, { recursive: true, force: true }))

test('a page reads the same size whatever the folder its package is built in is called', async () => {
  const sizes = []
  for (const name of ['budget-aaaaaa', 'budget-Zq9Xw3', 'a-folder-of-another-length']) {
    const dist = join(root, name)
    mkdirSync(dist)
    writeFileSync(join(dist, 'part.js'), `export const part = globalThis.a ? 'one' : 'two'\n`)
    writeFileSync(
      join(dist, 'index.js'),
      `import { part } from './part.js'\nexport const whole = () => [part, part]\n`,
    )
    const { brotli } = await measure(root, `export * from 'pkg'`, join(dist, 'index.js'))
    sizes.push(brotli)
  }
  expect(sizes[0]).toBeGreaterThan(0)
  expect(new Set(sizes).size).toBe(1)
}, 60_000)
