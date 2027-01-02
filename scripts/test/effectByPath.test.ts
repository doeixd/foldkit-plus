// @vitest-environment node
/**
 * A page built with esbuild pays for what a package's files import from
 * Effect's root: 7,000 to 28,000 bytes more than by path on the pages of
 * `metakitBudgets.test.ts`, and 246,000 on one that imports Effect by path itself.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as esbuild from 'esbuild'
import { build, type UserConfig } from 'tsdown'
import { afterAll, expect, test } from 'vitest'
import { effectByPath } from '../effect-by-path.mjs'
import { buildPublished, packages, scratchIn } from './pageBuild.js'

const root = scratchIn('metakit', 'by-path-')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const filesIn = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).map(file => join(dir, file))

test('no built file of MetaKit reads the root of Effect, and a page of it loads none', async () => {
  const index = await buildPublished('metakit', root)
  const built = filesIn(join(root, 'dist')).filter(file => file.endsWith('.js'))
  const importing = (from: RegExp) => built.filter(file => from.test(readFileSync(file, 'utf8')))
  expect(importing(/(?:from|import)\s*\(?\s*["']effect["']/)).toEqual([])
  expect(importing(/from "effect\/Option"/).length).toBeGreaterThan(100)

  writeFileSync(join(root, 'use.mjs'), `import { Expr } from 'pkg'\nconsole.log(Expr.lit(1))`)
  const { metafile } = await esbuild.build({
    entryPoints: [join(root, 'use.mjs')],
    alias: { pkg: index },
    external: ['z3-solver'],
    bundle: true,
    format: 'esm',
    metafile: true,
    write: false,
  })
  const loaded = Object.keys(metafile.inputs)
  expect(loaded.some(file => file.endsWith('/effect/dist/Schema.js'))).toBe(true)
  expect(loaded.filter(file => file.endsWith('/effect/dist/index.js'))).toEqual([])
}, 240_000)

/** What `source` is built to, in a folder of its own. */
const written = async (name: string, source: string): Promise<string> => {
  const dir = join(root, name)
  mkdirSync(dir)
  writeFileSync(join(dir, 'a.ts'), source)
  await build({
    config: false,
    cwd: dir,
    entry: ['a.ts'],
    format: ['esm'],
    fixedExtension: false,
    dts: false,
    logLevel: 'silent',
    deps: { neverBundle: ['effect'] },
    plugins: [effectByPath()],
  })
  return readFileSync(join(dir, 'dist', 'a.js'), 'utf8')
}

test('a namespace, a function and a renamed one are each imported from their module', async () => {
  const code = await written(
    'names',
    `/** é — 😀 */\nexport const before = '😀'\nimport { identity, Option as O, pipe as p, Schema } from 'effect'\nexport const all = [identity, O.none(), p(1), Schema.Int, before]`,
  )
  expect(code).toMatch(/import \* as \w+ from "effect\/Option";/)
  expect(code).toMatch(/import \* as Schema from "effect\/Schema";/)
  expect(code).toMatch(/import \{ identity, pipe \} from "effect\/Function";/)
  expect(code).not.toMatch(/["']effect["']/)
  expect(code).toContain('before = "😀"')
})

test.each([
  [
    'a name Effect has not',
    `import { Nothing } from 'effect'\nexport const x = Nothing`,
    '"Nothing"',
  ],
  ['the whole root', `import * as E from 'effect'\nexport const x = E`, 'takes the whole'],
  ['a re-export of everything', `export * from 'effect'`, 'takes the whole'],
])('a build fails on %s', async (name, source, refused) => {
  await expect(written(name.replaceAll(' ', '-'), source)).rejects.toThrow(refused)
})

test('every package is built with it, but for a file that carries Effect inside it', async () => {
  const names = readdirSync(packages).filter(name =>
    existsSync(join(packages, name, 'tsdown.config.ts')),
  )
  const without: Array<string> = []
  for (const name of names) {
    const made: UserConfig | ReadonlyArray<UserConfig> = (
      await import(`../../packages/${name}/tsdown.config.ts`)
    ).default
    for (const config of [made].flat())
      if (!JSON.stringify(config.plugins ?? []).includes('"effect-by-path"'))
        without.push(`${name}: ${JSON.stringify(config.entry)}`)
  }
  expect(without).toEqual(['plus: ["src/cli.ts"]'])
})
