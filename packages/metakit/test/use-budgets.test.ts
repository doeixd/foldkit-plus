/**
 * What an application that reads one thing of MetaKit takes with it, in both
 * bundlers it is built with: Rolldown (through Vite, as the pages are) and
 * esbuild (as a Cloudflare Worker is, `scripts/bundle-report.mjs`). The
 * fixtures are built against `dist`, resolved through the package's `exports`
 * as an installed application gets it.
 *
 * Broken in turn: `pnpm mutate packages/metakit/test/use-budgets.mutations.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import * as vite from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mutation } from '../../../scripts/mutation-plugin.mjs'

const here = dirname(fileURLToPath(import.meta.url))
// Beside the example whose `node_modules` links the package, so a bare import resolves as an application's does.
const application = resolve(here, '../../../examples/metakit')
let scratch = ''

const pathFixture = `import * as Path from '@doeixd/metakit/path'
const path = Path.of()
console.log(path.segments)
`

const literalFixture = `import * as Expr from '@doeixd/metakit/expr'
console.log(Expr.lit(1))
`

// The defect the subpath avoids: esbuild keeps the whole namespace that a barrel re-exports by name.
const rootLiteralFixture = `import { Expr } from '@doeixd/metakit'
console.log(Expr.lit(1))
`

type Reading = { readonly bytes: number; readonly modules: ReadonlyArray<string> }

// Rolldown names the `dist` file; esbuild follows its source map to the `src` file it came from.
const metakitModule = (id: string): string | undefined =>
  /(?:^|\/)metakit\/(?:dist|src)\/(.+)\.(?:js|ts)$/.exec(id.replaceAll('\\', '/'))?.[1]

const names = (ids: Iterable<string>): ReadonlyArray<string> =>
  [...new Set([...ids].flatMap(id => metakitModule(id) ?? []))].sort()

const inRolldown = async (name: string, source: string): Promise<Reading> => {
  const dir = join(scratch, `rolldown-${name}`)
  mkdirSync(dir)
  writeFileSync(join(dir, 'main.mjs'), source)
  const output = await vite.build({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    plugins: [mutation()],
    build: {
      write: false,
      minify: true,
      target: 'es2022',
      rolldownOptions: { input: join(dir, 'main.mjs'), output: { entryFileNames: 'out.js' } },
    },
  })
  const results = Array.isArray(output) ? output : [output]
  const chunks = results
    .flatMap(result => ('output' in result ? result.output : []))
    .flatMap(chunk => (chunk.type === 'chunk' ? [chunk] : []))
  return {
    bytes: chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk.code), 0),
    modules: names(
      chunks.flatMap(chunk =>
        Object.entries(chunk.modules).flatMap(([id, rendered]) =>
          rendered.renderedLength > 0 ? [id] : [],
        ),
      ),
    ),
  }
}

const inEsbuild = async (name: string, source: string): Promise<Reading> => {
  const dir = join(scratch, `esbuild-${name}`)
  mkdirSync(dir)
  writeFileSync(join(dir, 'main.mjs'), source)
  const result = await esbuild.build({
    entryPoints: [join(dir, 'main.mjs')],
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    conditions: ['workerd', 'worker', 'browser'],
    external: ['cloudflare:workers', 'node:*'],
    metafile: true,
    write: false,
    logLevel: 'silent',
  })
  const [output] = Object.values(result.metafile.outputs)
  return {
    bytes: result.outputFiles.reduce((total, file) => total + file.contents.byteLength, 0),
    modules: names(
      Object.entries(output?.inputs ?? {}).flatMap(([id, input]) =>
        input.bytesInOutput > 0 ? [id] : [],
      ),
    ),
  }
}

/**
 * The ceiling (the measured bytes, 2026-12-04, plus about 2%) and the MetaKit
 * modules kept, the same in both bundlers. The measured bytes: path 32,439 in
 * Rolldown and 86,366 in esbuild; literal 15,794 and 25,142.
 */
const pathModules = ['absenceShape', 'nodeKey', 'nodeOps', 'nodeTree', 'path', 'pathRoot', 'plain']
const literalModules = ['expr', 'nodeKey', 'nodeOps', 'nodeTree', 'ops/core', 'path', 'plain']
const budgets = {
  path: {
    rolldown: { ceiling: 33_100, modules: pathModules },
    esbuild: { ceiling: 88_100, modules: pathModules },
  },
  literal: {
    rolldown: { ceiling: 16_110, modules: literalModules },
    esbuild: { ceiling: 25_650, modules: literalModules },
  },
}

const readings = new Map<string, Reading>()

describe('what one read of MetaKit takes into an application', () => {
  beforeAll(() => {
    scratch = mkdtempSync(join(application, '.use-budgets-'))
  })
  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  const cases = [
    ['path', pathFixture],
    ['literal', literalFixture],
  ] as const
  const bundlers = [
    ['rolldown', inRolldown],
    ['esbuild', inEsbuild],
  ] as const

  for (const [fixture, source] of cases) {
    for (const [bundler, bundle] of bundlers) {
      it(`${fixture} by subpath, in ${bundler}: within its ceiling, with the modules it needs`, async () => {
        const reading = await bundle(`${fixture}-${bundler}`, source)
        readings.set(`${fixture}/${bundler}`, reading)
        const budget = budgets[fixture][bundler]
        const unexpected = reading.modules.filter(name => !budget.modules.includes(name))
        const missing = budget.modules.filter(name => !reading.modules.includes(name))
        expect(
          unexpected,
          `${fixture} in ${bundler} now keeps MetaKit modules it did not: ${unexpected.join(', ')}`,
        ).toEqual([])
        expect(missing, `${fixture} in ${bundler} no longer keeps: ${missing.join(', ')}`).toEqual(
          [],
        )
        expect(
          reading.bytes,
          `${fixture} in ${bundler} measured ${reading.bytes} bytes`,
        ).toBeLessThanOrEqual(budget.ceiling)
      })
    }
  }

  // Both keep the same MetaKit and Effect modules; Rolldown then cuts more statements out of
  // Effect's. The done-when of W12 item 41 asks for 5%; the reading is 59%, so this holds the
  // ratio where it is, and the item's claim stays open.
  it('the literal costs a Worker no more than 1.65 times what it costs a page', async () => {
    const rolldown =
      readings.get('literal/rolldown') ?? (await inRolldown('ratio-r', literalFixture))
    const worker = readings.get('literal/esbuild') ?? (await inEsbuild('ratio-e', literalFixture))
    expect(worker.bytes / rolldown.bytes).toBeLessThan(1.65)
  })

  it('the same literal read from the root entry is more than ten times larger in esbuild', async () => {
    const root = await inEsbuild('root-literal', rootLiteralFixture)
    const subpath = await inEsbuild('root-baseline', literalFixture)
    expect(root.bytes, `root ${root.bytes} bytes, subpath ${subpath.bytes}`).toBeGreaterThan(
      subpath.bytes * 10,
    )
  })
})
