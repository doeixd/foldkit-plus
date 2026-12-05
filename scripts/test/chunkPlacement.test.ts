// @vitest-environment node
/**
 * Where a module only a lazy route calls lands (W12 item 41 part j). The bundler assigns a module
 * to a chunk, not a statement: when the start page imports one export of a module and a lazy route
 * another, the module is in the start chunk and so is everything the second export imports. Code
 * splitting settings move the modules into chunks of their own, and the start chunk still loads
 * them. Only the lazy route's code in a module of its own leaves the start chunk free of them.
 * `chunk-fixture/kit.ts` stands for a MetaKit module and `KIT_MARKER` for its code.
 */
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { build, type Rolldown } from 'vite'

const root = resolve(import.meta.dirname, 'chunk-fixture')

type Chunk = Extract<Rolldown.RolldownOutput['output'][number], { type: 'chunk' }>

/** The code the start page loads at once: its entry chunk and every chunk that one imports, however deep. */
const loadedAtStart = async (
  start: string,
  options: Rolldown.RolldownOptions = {},
): Promise<{ readonly start: string; readonly lazy: string }> => {
  const built = await build({
    configFile: false,
    logLevel: 'silent',
    root,
    build: {
      write: false,
      minify: false,
      rolldownOptions: { ...options, input: resolve(root, start) },
    },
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
  const code = (wanted: boolean) =>
    chunks
      .filter(chunk => seen.has(chunk.fileName) === wanted)
      .map(chunk => chunk.code)
      .join('\n')
  return { start: code(true), lazy: code(false) }
}

test('a module the start page and a lazy route both import carries the route code into the start chunk', async () => {
  const { start, lazy } = await loadedAtStart('mixedStart.ts')
  expect(start).toContain('KIT_MARKER')
  expect(lazy).not.toContain('KIT_MARKER')
})

test.each([
  ['strict execution order', { output: { strictExecutionOrder: true } }],
  [
    'a chunk for the module, by the entries that import it',
    {
      output: {
        codeSplitting: { groups: [{ name: 'kit', test: /[\\/]kit\.ts$/, entriesAware: true }] },
      },
    },
  ],
  [
    'a chunk for both modules, by the entries that import them',
    {
      output: {
        codeSplitting: {
          groups: [{ name: 'shared', test: /[\\/](kit|mixed)\.ts$/, entriesAware: true }],
        },
      },
    },
  ],
] satisfies ReadonlyArray<readonly [string, Rolldown.RolldownOptions]>)(
  'the start page still loads the route code under %s',
  async (_name, options) => {
    const { start } = await loadedAtStart('mixedStart.ts', options)
    expect(start).toContain('KIT_MARKER')
  },
)

test('route code in a module of its own is not loaded by the start page', async () => {
  const { start, lazy } = await loadedAtStart('splitStart.ts')
  expect(start).not.toContain('KIT_MARKER')
  expect(lazy).toContain('KIT_MARKER')
})

// A destructured namespace (`const { fold } = Remote`) is a value: Rolldown builds the namespace
// object with its runtime helper `__exportAll`. When the start page and a lazy route both build
// one, Rolldown 1.2 (Vite 8.3) put the helper in the route's chunk, since it counted the start
// page's unused import of the route's package (`namespaceShared.ts`) as an edge it already has,
// and the start page then loaded the route to reach the helper. Rolldown 1.3 (Vite 8.4.1) gives
// the helper a chunk of its own. Read by member, neither side builds the object or needs the helper.
test('a start page and a lazy route that read namespaces by member load apart', async () => {
  const { start, lazy } = await loadedAtStart('namespaceStart.ts')
  expect(start).not.toContain('NAMESPACE_ROUTE_MARKER')
  expect(start).not.toContain('__exportAll')
  expect(lazy).toContain('NAMESPACE_ROUTE_MARKER')
})

// Fixed in Rolldown 1.3.4; on 1.2.15 the start page loaded the route for the helper.
test('destructured on both sides, the start page no longer loads the route for the helper', async () => {
  const { start, lazy } = await loadedAtStart('destructuredStart.ts')
  expect(start).not.toContain('NAMESPACE_ROUTE_MARKER')
  expect(lazy).toContain('NAMESPACE_ROUTE_MARKER')
})
