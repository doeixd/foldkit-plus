/**
 * Run `node bench/union-move.mjs [--baseline REF] [--smoke | --extended]` from packages/metakit.
 * Use --extended for five warmups and 31 alternating samples per case on a noisy machine.
 * Compare this tree to the parent of the row 296 switch (#1007). Each printed
 * page takes the original state. Evaluation takes its own previous result.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { build } from 'esbuild'
import { Option, Result, Schema as S } from 'effect'

const {
  values: { baseline, smoke, extended },
} = parseArgs({
  options: {
    baseline: { type: 'string', default: '6244303c1d8fe70d959313031ecfa008dce35e2f' },
    smoke: { type: 'boolean' },
    extended: { type: 'boolean' },
  },
})
if (smoke && extended) throw new Error('Choose either --smoke or --extended.')
const src = resolve(import.meta.dirname, '../src')
const git = (args, input) =>
  execFileSync('git', args, { cwd: src, input, maxBuffer: 64 * 1024 * 1024 })
const commit = ref =>
  git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])
    .toString()
    .trim()
const before = commit(baseline)

// Read the entire old source graph in two Git calls. In particular, a printed
// page must import its own lowered runtime, even if a file has since moved.
function historical(ref) {
  const entries = git(['ls-tree', '-r', '--format=%(objectname) %(path)', ref, '--', '.'])
    .toString()
    .trimEnd()
    .split('\n')
  const blobs = git(
    ['cat-file', '--batch'],
    entries.map(line => line.split(' ')[0]).join('\n') + '\n',
  )
  let start = 0
  const files = new Map(
    entries.map(line => {
      const end = blobs.indexOf(10, start)
      const [id, type, size] = blobs.subarray(start, end).toString().split(' ')
      assert.equal(type, 'blob')
      assert(line.startsWith(id + ' '))
      start = end + Number(size) + 2
      return [resolve(src, line.slice(id.length + 1)), blobs.subarray(end + 1, start - 1)]
    }),
  )
  return {
    name: 'historical',
    setup(builder) {
      builder.onResolve({ filter: /^\.|^@doeixd\/metakit\/lowered/ }, ({ path, resolveDir }) => ({
        path: lowered[path] ?? resolve(resolveDir, path.replace(/\.js$/, '.ts')),
        namespace: 'historical',
      }))
      builder.onLoad({ filter: /.*/, namespace: 'historical' }, ({ path }) => {
        assert(files.has(path), path)
        return { contents: files.get(path), loader: 'ts', resolveDir: dirname(path) }
      })
    },
  }
}

const rows = S.Array(
  S.Union([
    S.Struct({ id: S.Int, a: S.Int }),
    S.Struct({ id: S.Int, b: S.optionalKey(S.Option(S.Int)) }),
  ]),
)
const box = S.Struct({ count: S.Int, rows })
const state = S.Struct({ count: S.Int, rows, target: rows, box })
const input = S.Struct({})

const lowered = {
  '@doeixd/metakit/lowered': join(src, 'lowered.ts'),
  '@doeixd/metakit/lowered/structured': join(src, 'loweredStructured.ts'),
}
async function version(plugins) {
  const scratch = resolve(import.meta.dirname, '../.tsbuild')
  mkdirSync(scratch, { recursive: true })
  const dir = mkdtempSync(join(scratch, 'union-move-'))
  async function load(name, contents) {
    const outfile = join(dir, name + '.mjs')
    const { metafile } = await build({
      stdin: { contents, resolveDir: src },
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile,
      metafile: true,
      alias: plugins.length === 0 ? lowered : {},
      absWorkingDir: src,
      external: name === 'host' ? ['effect'] : [],
      plugins,
    })
    if (name !== 'host')
      assert(!Object.keys(metafile.inputs).some(path => path.includes('/effect/')))
    return import(pathToFileURL(outfile).href)
  }
  try {
    const { Transition, Compile, make } = await load(
      'host',
      `
        export * as Transition from './transition.js'
        export * as Compile from './compile.js'
        export { make } from './ops/rec.js'
      `,
    )
    const writes = {
      field: s => Transition.add(s.count, 1),
      self: s => Transition.set(s.rows, s.rows),
      carry: s => Transition.set(s.box, make(box, { count: s.count, rows: s.rows })),
      move: s => Transition.set(s.target, s.rows),
    }
    const cases = {}
    for (const [name, write] of Object.entries(writes)) {
      const definition = Transition.make({ state, input, apply: ({ state }) => [write(state)] })
      const page = (await load(name, Compile.source(Compile.transition(definition)))).default
      cases[name] = {
        own: s => Result.getOrThrow(Transition.step(definition, s, {})).state,
        page: s => {
          const result = page(s, {})
          if (!result.ok) throw Error(JSON.stringify(result.why))
          return result.state
        },
      }
    }
    return cases
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function runner(step, name, mode, count) {
  const makeRows = () =>
    Array.from({ length: count }, (_, id) => {
      if (id % 2 === 0) return { id, a: id }
      if (id % 4 === 1)
        return { id, b: mode === 'page' ? { _tag: 'Some', value: id } : Option.some(id) }
      return { id }
    })
  const original = { count: 1, rows: makeRows(), target: [], box: { count: 0, rows: [] } }
  const rows = makeRows()
  let current = original
  const run = () => {
    current = step(mode === 'page' ? original : current)
  }
  const check = calls =>
    assert.deepEqual(current, {
      count: name === 'field' ? 1 + (mode === 'page' ? 1 : calls) : 1,
      rows,
      target: name === 'move' ? rows : [],
      box: name === 'carry' ? { count: 1, rows } : { count: 0, rows: [] },
    })
  run()
  check(1)
  return { run, check }
}

const versions = [await version([historical(before)]), await version([])]
const { samples, warmups } = extended
  ? { samples: 31, warmups: 5 }
  : { samples: smoke ? 1 : 7, warmups: smoke ? 0 : 2 }
const cells = []
for (const count of smoke ? [12] : [1_000, 10_000]) {
  for (const mode of ['page', 'own']) {
    for (const name of Object.keys(versions[0])) {
      const work = versions.map(v => runner(v[name][mode], name, mode, count))
      const times = [[], []]
      for (let pass = -warmups; pass < samples; pass++) {
        for (const index of pass % 2 ? [1, 0] : [0, 1]) {
          const start = performance.now()
          work[index].run()
          const elapsed = performance.now() - start
          if (pass >= 0) times[index].push(elapsed)
        }
      }
      for (const r of work) r.check(1 + warmups + samples)
      const [baselineMs, currentMs] = times.map(
        values => values.toSorted((a, b) => a - b)[Math.floor(samples / 2)],
      )
      cells.push({ count, mode, name, baselineMs, currentMs, ratio: currentMs / baselineMs, times })
    }
  }
}
console.log(
  smoke
    ? 'Union move smoke passed'
    : JSON.stringify({
        node: process.version,
        samples,
        warmups,
        baseline: before,
        workingTreeBase: commit('HEAD'),
        cells,
      }),
)
