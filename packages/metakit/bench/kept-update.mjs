/**
 * Run `node bench/kept-update.mjs` from packages/metakit in a clone with
 * both commits below. Repeat in fresh processes to see the timing spread.
 *
 * Only entry varies. Keep today's change capture, view, table and copy
 * primitives in one bundle. The retired plain copier is a timing control
 * for these plain rows only. It could reread caller data on fallback.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { Schema } from 'effect'

const src = resolve(import.meta.dirname, '../src')
const versions = {
  plain: 'a1ef01d71a9d7c332b797bca8c88d8a73067c09f',
  checked: 'cef34f9d73bec716cecee7efea2308d88ee98ca0',
}

const bundle = async () => {
  const dir = mkdtempSync(join(import.meta.dirname, '.kept-update-'))
  try {
    const outfile = join(dir, 'update.mjs')
    await build({
      stdin: {
        resolveDir: src,
        contents: `
          export { enteringStage as plain } from 'plain:keptIngress'
          export { plainCopy } from 'plain:plainCopy'
          export { enteringStage as checked } from 'checked:keptIngress'
          export { enteringStage as compiled, enteringDeltas } from './keptIngress.js'
          export { filter, initOperator, stepOperator, updatedChange } from './kept.js'
          export { stepOperatorIn } from './keptOperators.js'
          export { Ord } from './index.js'
        `,
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      external: ['effect'],
      outfile,
      plugins: [
        {
          name: 'historical-entry',
          setup(builder) {
            builder.onResolve({ filter: /^(plain|checked):/ }, ({ path }) => ({
              path,
              namespace: 'entry',
            }))
            // plainCopy used the old elementAt export for lists of objects.
            builder.onResolve(
              { namespace: 'entry', filter: /^\.\/(plainCopy|stateCopyForms)\.js$/ },
              ({ path, importer }) =>
                importer.startsWith('plain:')
                  ? { path: 'plain:' + path.slice(2, -3), namespace: 'entry' }
                  : undefined,
            )
            builder.onLoad({ namespace: 'entry', filter: /.*/ }, ({ path }) => {
              const [mode, file] = path.split(':')
              const source = `${versions[mode]}:packages/metakit/src/${file}.ts`
              return {
                contents: execFileSync('git', ['show', source], { cwd: src }),
                resolveDir: src,
                loader: 'ts',
              }
            })
          },
        },
      ],
    })
    return await import(pathToFileURL(outfile).href)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const K = await bundle()
const Row = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  n: Schema.Int,
  tags: Schema.Array(Schema.String),
})
const row = (i, n) => ({ id: 'r' + i, name: 'item' + i, n, tags: ['one', 'two'] })
const entries = Array.from({ length: 10_000 }, (_, i) => ['r' + i, row(i, 1)])
const start = K.initOperator(
  Schema.Array(Row),
  K.filter(Row, $ => K.Ord.gt($.n, 0)),
  entries,
)
const change = n => [K.updatedChange('r5000', row(5000, n))]
const step = (enteringStage, state, changes) =>
  K.stepOperatorIn(state, K.enteringDeltas(enteringStage(state.spec), changes))

const modes = ['plain', 'checked', 'compiled']
// A fallback would compare two walks and never exercise the old plain copier.
const sample = row(5000, 2)
assert.deepEqual(K.plainCopy(Row.ast, sample), sample)
const expected = K.stepOperator(start, change(2)).deltas
assert.equal(expected.length, 1)
assert.equal(expected[0]._tag, 'Updated')
assert.deepEqual(expected[0].after, sample)
for (const mode of modes) {
  const changes = change(2)
  const { deltas } = step(K[mode], start, changes)
  assert.deepEqual(deltas, expected)
  assert.notEqual(deltas[0].after, changes[0].after)
  assert.notEqual(deltas[0].after.tags, changes[0].after.tags)
}

const batch = enteringStage => {
  let state = start
  let updates = 0
  const before = performance.now()
  for (let i = 0; i < 1_000; i++) {
    const result = step(enteringStage, state, change(i + 2))
    state = result.state
    updates += result.deltas.length
  }
  const elapsed = performance.now() - before
  assert.equal(updates, 1_000)
  return elapsed // ms per thousand updates = µs per update
}

// Every order twice, reversing adjacent batches to spread the cost of GC.
const orders = [
  [0, 1, 2],
  [2, 1, 0],
  [1, 2, 0],
  [0, 2, 1],
  [2, 0, 1],
  [1, 0, 2],
]
const samples = Object.fromEntries(modes.map(mode => [mode, []]))
for (let pass = -4; pass < 12; pass++) {
  for (const index of orders[(pass + orders.length) % orders.length]) {
    const mode = modes[index]
    const elapsed = batch(K[mode])
    if (pass >= 0) samples[mode].push(elapsed)
  }
}
const median = values => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = sorted.length / 2
  return (sorted[middle - 1] + sorted[middle]) / 2
}
console.log(
  JSON.stringify({
    node: process.version,
    head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).trim(),
    medianMicroseconds: Object.fromEntries(modes.map(mode => [mode, median(samples[mode])])),
    samples,
  }),
)
