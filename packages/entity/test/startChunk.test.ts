// @vitest-environment node
/**
 * A bundler places whole modules: a module holding a statement a page runs at
 * start has every module it imports placed in the start chunk, even what only
 * a lazy route calls (`scripts/test/chunkPlacement.test.ts`). So the modules a
 * page runs to declare its domain (`Entity.define`, the kernel's operators
 * through `makeOperator`) import nothing that reaches the expression judge or
 * a custom operation's validator, and a page that judges only in a lazy route
 * starts without them. Built from the sources by Vite, as a page is.
 */
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { build, type Rolldown } from 'vite'
import { mutation } from '../../../scripts/mutation-plugin.mjs'

type Chunk = Extract<Rolldown.RolldownOutput['output'][number], { type: 'chunk' }>

const root = resolve(import.meta.dirname, 'start-fixture')

/** The modules of the chunks the start page loads at once, and of the rest. */
const placed = async () => {
  const built = await build({
    configFile: false,
    logLevel: 'silent',
    root,
    plugins: [mutation()],
    build: { write: false, minify: false, rolldownOptions: { input: resolve(root, 'start.ts') } },
  })
  const chunks = [built]
    .flat()
    .flatMap(result => ('output' in result ? result.output : []))
    .flatMap((output): ReadonlyArray<Chunk> => (output.type === 'chunk' ? [output] : []))
  const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
  const seen = new Set<string>()
  const visit = (chunk: Chunk | undefined): void => {
    if (chunk === undefined || seen.has(chunk.fileName)) return
    seen.add(chunk.fileName)
    for (const name of chunk.imports) visit(byName.get(name))
  }
  visit(chunks.find(chunk => chunk.isEntry))
  const modules = (wanted: boolean) =>
    chunks
      .filter(chunk => seen.has(chunk.fileName) === wanted)
      .flatMap(chunk => chunk.moduleIds.map(id => id.replaceAll('\\', '/')))
  return { start: modules(true), lazy: modules(false) }
}

/**
 * Modules only a route that judges, or defines an operator, runs; and
 * `Entity.sets`, which reads expressions and which this page never calls.
 */
const routeOnly =
  /\/(entity\/src\/(invariant|evaluate|judgeRun|sets)|metakit\/(src|dist)\/(ops\/judge|operationDefine))\.(ts|js)$/

test('a page that declares its domain at start loads the judge and the operation validator only with the route that uses them', async () => {
  const { start, lazy } = await placed()
  expect(start.filter(id => routeOnly.test(id))).toEqual([])
  // The check can fail: the route does hold them.
  expect(lazy.filter(id => routeOnly.test(id))).toHaveLength(6)
}, 120_000)
