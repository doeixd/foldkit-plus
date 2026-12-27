// @vitest-environment node
/** `pnpm example <file>` runs a file against the workspace's source, not its builds. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect, test } from 'vitest'

const root = resolve(import.meta.dirname, '../..')

const run = (file: string) =>
  spawnSync('node', ['scripts/example.mjs', file], { cwd: root, encoding: 'utf8' })

test('a file runs, and the workspace packages it imports are their source', () => {
  const { status, stdout, stderr } = run('examples/metakit/test/fixtures/whereFrom.ts')
  expect(stderr).toBe('')
  const frames = stdout.replaceAll('\\', '/')
  expect(frames).toContain('packages/metakit/src/')
  expect(frames).not.toContain('packages/metakit/dist/')
  expect(status).toBe(0)
}, 60_000)

// The repository's own packages may or may not have been built where this
// runs, and with no build the source is all there is to load. This one has
// both, so which was loaded shows.
test('a linked package that has a build is still loaded from its source', () => {
  const at = mkdtempSync(join(tmpdir(), 'foldkit-example-'))
  try {
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(at, path)), { recursive: true })
      writeFileSync(join(at, path), text)
    }
    write(
      'pkg/package.json',
      JSON.stringify({
        name: 'foldkit-probe',
        type: 'module',
        exports: { '.': { 'foldkit-plus:source': './src.ts', import: './dist.js' } },
      }),
    )
    write('pkg/src.ts', "export const from: string = 'source'\n")
    write('pkg/dist.js', "export const from = 'build'\n")
    write('main.ts', "import { from } from 'foldkit-probe'\nconsole.log(from)\n")
    mkdirSync(join(at, 'node_modules'))
    symlinkSync(join(at, 'pkg'), join(at, 'node_modules/foldkit-probe'), 'junction')

    const { status, stdout, stderr } = run(join(at, 'main.ts'))
    expect(stderr).toBe('')
    expect(stdout.trim()).toBe('source')
    expect(status).toBe(0)
  } finally {
    rmSync(at, { recursive: true, force: true })
  }
}, 60_000)
