// @vitest-environment node
/** `pnpm example <file>` runs a file against the workspace's source, not its builds. */
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'

const root = resolve(import.meta.dirname, '../..')

test('a file runs, and the workspace packages it imports are their source', () => {
  const { status, stdout, stderr } = spawnSync(
    'node',
    ['scripts/example.mjs', 'examples/metakit/test/fixtures/whereFrom.ts'],
    { cwd: root, encoding: 'utf8' },
  )
  expect(stderr).toBe('')
  const frames = stdout.replaceAll('\\', '/')
  expect(frames).toContain('packages/metakit/src/')
  expect(frames).not.toContain('packages/metakit/dist/')
  expect(status).toBe(0)
}, 60_000)
