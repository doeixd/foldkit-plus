/**
 * What a published function answers never rests on what was loaded or called before it. A term asks
 * for what reads a place by its Schema (`src/placeReaders.ts`) and does not bring it, so whichever
 * published function is first given a Schema has to. Each call here is the first one made in a page
 * that imports one entry of MetaKit and nothing else of it, in a copy of its own.
 *
 * `pnpm mutate packages/metakit/test/makers-alone.mutations.ts`.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Effect, Schema } from 'effect'
import { build } from 'esbuild'
import { afterAll, describe, expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import { workerMutation } from '../../../scripts/mutation-plugin.mjs'

const packageDir = fileURLToPath(new URL('../', import.meta.url))

/** What each page has beside the entry it imports as `M`. */
const PAGE = `
const Row = Schema.Struct({ n: Schema.Int, o: Schema.Option(Schema.Int), u: Schema.Unknown })
const Equal = Schema.Struct({ n: Schema.Int, o: Schema.Option(Schema.Int) })
const row = { n: 1, o: Option.some(1), u: 1 }
const Empty = Schema.Struct({})
const Answer = Schema.NullOr(Schema.Int)
const int = Option.some(Schema.Int.ast)
const step = made => Result.getOrThrow(made)
const refused = make => {
  try { make(); return false } catch (error) { return /makes a path with no Schema/.test(error.message) }
}
`

const Read = Schema.Struct({
  n: Schema.Int,
  o: Schema.Option(Schema.Int),
  u: Schema.Unknown,
})
const term = JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(Path.from(Read).o)))
const move = Transition.make({
  state: Read,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, 2)],
})
const bundle = JSON.stringify(
  await Effect.runPromise(Artifact.encodeTransitionBundle(move, { profile: Language.safeIntK3 })),
)

/** By entry, each published function that is given a Schema, called with one, and what it gives. */
const CALLS: Readonly<Record<string, Readonly<Record<string, readonly [string, unknown]>>>> = {
  '.': {
    'Node.Path': [
      `M.Expr.evaluate(M.Expr.fromNode(M.Node.Path({ segments: ['n'], ast: Option.none() })), row)`,
      1,
    ],
    'Node.Path, given a Schema': [
      `refused(() => M.Node.Path({ segments: ['n'], ast: int }))`,
      true,
    ],
    'Path.make': [`M.Expr.evaluate(M.Path.make(['n'], int), row)`, 1],
    'Path.root': [`M.Expr.evaluate(M.Path.root(Option.some(Row.ast)), row).o`, 1],
    'Path.forSchema': [`M.Expr.evaluate(M.Path.forSchema(Row).o, row)`, 1],
    'Path.from': [`M.Expr.evaluate(M.Path.from(Row).o, row)`, 1],
    'Path.forEnv': [`M.Expr.evaluate(M.Path.forEnv({ row: Row }).row.o, { row })`, 1],
    'Transition.make': [
      `step(M.Transition.step(M.Transition.make({ state: Row, input: Empty, apply: ({ state }) => [M.Transition.set(state.n, 2)] }), row, {})).state.n`,
      2,
    ],
    'Transition.make, of no path': [
      `step(M.Transition.step(M.Transition.make({ state: Row, input: Empty, apply: () => [] }), row, {})).state === row`,
      true,
    ],
    'Rec.make': [`M.Expr.evaluate(M.Rec.make(Row, { n: 1, o: 2, u: null }), {}).o`, 2],
    'Rec.make, of a set': [
      `M.Expr.evaluate(M.Rec.make(Schema.Struct({ t: M.Sets.of(Schema.Int) }), { t: [1, 1] }), {}).t.length`,
      1,
    ],
    'Eq.equivalence': [
      `M.Eq.equivalence(Equal)({ n: 1, o: Option.none() }, { n: 1, o: Option.none() })`,
      true,
    ],
    'Ord.order': [`M.Ord.order(Schema.Int)(1, 2)`, -1],
  },
  './node': {
    Path: [`M.key(M.Path({ segments: ['n'], ast: Option.none() }))`, '$["n"]'],
    'Path, given a Schema': [`refused(() => M.Path({ segments: ['n'], ast: int }))`, true],
  },
  './path': {
    make: [`M.segmentsOf(M.make(['n'], int))`, ['n']],
    root: [`M.segmentsOf(M.root(Option.some(Row.ast)))`, []],
    from: [`M.segmentsOf(M.from(Row).o)`, ['o']],
    forEnv: [`M.segmentsOf(M.forEnv({ row: Row }).row.o)`, ['row', 'o']],
    get: [`Option.isSome(M.get(M.from(Row).o, row))`, true],
  },
  './transition': {
    make: [
      `step(M.step(M.make({ state: Row, input: Schema.Struct({ by: Schema.Int }), apply: ({ state, input }) => [M.set(state.n, input.by), M.set(state.o, null)] }), row, { by: 3 })).state.n`,
      3,
    ],
    opaque: [
      `step(M.step(M.opaque({ name: 'x', state: Row, input: Empty, reads: ({ state }) => [state.n], writes: ({ state }) => [state.n], run: state => ({ ...state, n: 3 }) }), row, {})).state.n`,
      3,
    ],
  },
  './build': {
    readBy: [`M.givenTo(M.readBy(Row.ast, row), Option.some(Row.ast), undefined) === row`, true],
    readWhole: [`M.readWhole(Row.ast, row).o`, 1],
    givenTo: [`M.givenTo({ n: 1, o: 1, u: 1 }, Option.some(Row.ast), undefined).n`, 1],
    describedPath: [`M.describedPath({ segments: ['n'], ast: int }).segments`, ['n']],
    movesAsHeld: [`M.movesAsHeld(Row.ast, Row.ast)`, true],
  },
  './fn': {
    make: [`step(M.runChecked(M.make({ a: Row }, ({ a }) => a.o).returns(Answer), { a: row }))`, 1],
    'make, of no path': [
      `step(M.runChecked(M.make({ a: Schema.Int }, () => 1).returns(Schema.Int), { a: 1 }))`,
      1,
    ],
    constant: [`M.run(M.constant({ a: Schema.Int }, 1), { a: 1 })`, 1],
  },
  './machine': {
    make: [`typeof M.make({ state: Row, transitions: {} })`, 'object'],
    states: [`typeof M.states({ A: Row, B: Empty })`, 'object'],
  },
  './migration': {
    make: [`step(M.run(M.make({ from: Row, to: Row, transform: ({ from }) => from }), row)).n`, 1],
  },
  './kept': {
    'pipe, sort': [
      `M.evaluatePipeline(M.pipe(Schema.Array(Row), M.sort(Row, [{ by: r => r.n }])), [['a', row]]).value.length`,
      1,
    ],
    'pipeFold, sum': [
      `M.evaluatePipeline(M.pipeFold(M.pipe(Schema.Array(Row)), M.sum(Row, r => r.n)), [['a', row]]).value`,
      1,
    ],
    'pipeFold, of no path': [
      `M.evaluatePipeline(M.pipeFold(M.pipe(Schema.Array(Row)), M.count()), [['a', row]]).value`,
      1,
    ],
    evaluateOperator: [
      `M.evaluateOperator(Schema.Array(Row), M.distinct(Row, r => r.o), [['a', row]]).value.length`,
      1,
    ],
  },
  './artifact': {
    decodeForSchema: [
      `Effect.runPromise(M.encodeExpr(Effect.runSync(M.decodeForSchema(${term}, { schema: Row, result: Answer })))).then(JSON.stringify)`,
      term,
    ],
    decodeBundle: [
      `Effect.runPromise(M.decodeBundle(${bundle}, { env: { state: Row, input: Empty, supplied: Empty }, profile: ${JSON.stringify(Language.safeIntK3)} })).then(made => typeof made)`,
      'object',
    ],
    decodeValue: [`Effect.runPromise(M.decodeValue(1, { schema: Schema.Int }))`, 1],
    schemaInterface: [`typeof M.schemaInterface(Row)`, 'object'],
  },
  './operation': {
    define: [
      `typeof M.define({ id: 'a.b', version: 1, args: [Row], returns: Schema.Boolean })`,
      'function',
    ],
  },
  './policy': {
    make: [
      `Object.keys(M.make({ row: Schema.Struct({ b: Schema.Boolean }), principal: Row, rules: ({ row }) => ({ Read: row.b }) }).rules)`,
      ['Read'],
    ],
  },
  './relation': {
    define: [
      `typeof M.define({ name: 'r', from: Row, to: Row, by: r => r.n, key: r => r.n })`,
      'object',
    ],
  },
  './aggregates': { sum: [`typeof M.sum(Row, r => r.n)`, 'object'] },
  './rec': { make: [`typeof M.make(Row, { n: 1, o: 1, u: null })`, 'object'] },
  './eq': {
    equivalence: [
      `M.equivalence(Equal)({ n: 1, o: Option.none() }, { n: 1, o: Option.none() })`,
      true,
    ],
  },
  './ord': { order: [`M.order(Schema.Int)(1, 2)`, -1] },
  './arr': { keyed: [`typeof M.keyed(Row, r => r.n)`, 'function'] },
  './sets': { of: [`Schema.is(M.of(Schema.Int))(new Set([1]))`, true] },
  './graph': { unknownEdge: [`M.unknownEdge().knowledge`, 'unknown'] },
  './inspect': { toJsonSchema: [`typeof M.toJsonSchema(Row)`, 'object'] },
  './abstract': { covers: [`M.covers(Row)(row)`, true] },
  './conformance': { valuesForSchema: [`typeof M.valuesForSchema(Row)`, 'object'] },
  './prove': { schemaDirection: [`typeof M.schemaDirection(Row, Row)`, 'object'] },
}

/** The entries whose functions are given a Schema by no caller but through a value one above made: a term, a definition, a table. */
const GIVEN = new Set([
  './address',
  './aggregates/sql',
  './bool',
  './change',
  './compile',
  './compile/stored',
  './domain',
  './expr',
  './for',
  './graph/match',
  './graph/prune',
  './graph/readiness',
  './history',
  './interpreter',
  './journal',
  './journal/visible',
  './key',
  './keyed',
  './kit',
  './language',
  './language/sql',
  './loadables',
  './lowered',
  './lowered/observed',
  './lowered/structured',
  './num',
  './operation/sql',
  './opt',
  './pairs',
  './pass',
  './pass/laws',
  './sql',
  './sql/stored',
  './sql/writer',
  './store',
  './store/check',
  './str',
  './syntax',
  './temporal',
  './time',
  './tooling',
  './tooling/verify',
  './verdict',
  './vite',
  './vitest',
])

const scratch = mkdtempSync(join(tmpdir(), 'makers-alone-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const program = (entry: string, calls: (typeof CALLS)[string]) => `
import { Effect, Option, Result, Schema } from 'effect'
import * as M from '@doeixd/metakit${entry.slice(1)}'
${PAGE}
export default { ${Object.entries(calls)
  .map(([name, [code]]) => `${JSON.stringify(name)}: () => ${code}`)
  .join(',\n')} }`

const built = async (entry: string, calls: (typeof CALLS)[string]): Promise<string> => {
  const { outputFiles } = await build({
    stdin: { contents: program(entry, calls), loader: 'ts', resolveDir: packageDir },
    conditions: ['foldkit-plus:source'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['z3-solver'],
    write: false,
    logLevel: 'silent',
    plugins: [workerMutation()],
  })
  return outputFiles[0]!.text
}

describe.each(Object.entries(CALLS))('%s alone', (entry, calls) => {
  const code = built(entry, calls)
  it.each(Object.entries(calls))(
    '%s answers as the first call made',
    { timeout: 30_000 },
    async (name, [, answer]) => {
      const file = join(scratch, `${entry}-${name}`.replace(/\W+/g, '_') + '.mjs')
      writeFileSync(file, await code)
      const page: { default: Record<string, () => unknown> } = await import(
        /* @vite-ignore */ pathToFileURL(file).href
      )
      expect(await page.default[name]!()).toEqual(answer)
    },
  )
})

it('every published entry is asked here, or is given only what one asked here made', () => {
  const { exports }: { exports: Record<string, unknown> } = JSON.parse(
    readFileSync(`${packageDir}package.json`, 'utf8'),
  )
  expect(Object.keys(exports).sort()).toEqual([...Object.keys(CALLS), ...GIVEN].sort())
})
