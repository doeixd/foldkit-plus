/**
 * What reads a place by its Schema is handed to the readers of a term when a place is first read by
 * one, so that a page of loaded definitions holds no reader of Schemas (`src/keptSchemas.ts`). Each
 * page here is built and minified as an application's is, and is alone with its copy of MetaKit: a
 * program that reached a reader too early would throw, never read the place in some other way.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Effect, Schema } from 'effect'
import { build } from 'esbuild'
import { afterAll, describe, expect, it } from 'vitest'
import { Expr, Num, Path, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import { workerMutation } from '../../../scripts/mutation-plugin.mjs'

const packageDir = fileURLToPath(new URL('../', import.meta.url))

/** `program` built and minified as one page. */
const built = async (program: string): Promise<Buffer> => {
  const { outputFiles } = await build({
    stdin: { contents: program, loader: 'ts', resolveDir: packageDir },
    conditions: ['foldkit-plus:source'],
    bundle: true,
    minify: true,
    treeShaking: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    logLevel: 'silent',
    plugins: [workerMutation()],
  })
  return Buffer.from(outputFiles[0]!.contents)
}

const scratch = mkdtempSync(join(tmpdir(), 'place-readers-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let copies = 0
/** What a page gives as its default export; each load is a copy of MetaKit of its own. */
const opened = async (code: Buffer): Promise<unknown> => {
  copies++
  const file = join(scratch, `${copies}.mjs`)
  writeFileSync(file, code)
  const { default: given }: { default: unknown } = await import(
    /* @vite-ignore */ pathToFileURL(file).href
  )
  return given
}
const page = async (program: string): Promise<unknown> => opened(await built(program))

/** A row with each kind of part a term reads otherwise than it is held, in the page and here. */
const ROW = `
import { Effect, Option, Result, Schema } from 'effect'
import { Sets } from '@doeixd/metakit'
class Point extends Schema.Class('Point')({ x: Schema.Number }) {}
const Row = Schema.Struct({
  tags: Sets.of(Schema.String),
  note: Schema.Option(Schema.String),
  at: Point,
})
const row = { tags: new Set(['y', 'x']), note: Option.some('n'), at: new Point({ x: 1 }) }`

const Read = Schema.Struct({ tags: Sets.of(Schema.String), note: Schema.Option(Schema.String) })

/** A transition that puts a row of one list in another. */
const MOVES = `${ROW}
import { Arr, Transition } from '@doeixd/metakit'
const move = Transition.make({
  state: Schema.Struct({ from: Schema.Array(Row), to: Schema.Array(Row) }),
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.append(state.to, Arr.at(state.from, 0))],
})
const moves = () => {
  const { from, to } = Result.getOrThrow(Transition.step(move, { from: [row], to: [] }, {})).state
  return [to.length, to[0] === from[0]]
}`

describe('a page that reads a place by its Schema', () => {
  it('stores a row it only passes on as the object it is', async () => {
    expect(await page(`${MOVES}\nexport default moves()`)).toEqual([1, true])
  })

  it('reads what a decoded term says, and makes no path of its own', async () => {
    const read = Path.forSchema(Read)
    const wire = async <A>(term: Expr.Expr<typeof Read.Type, A>) =>
      JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term)))
    const given = await page(`${ROW}
import { decodeForSchema } from '@doeixd/metakit/artifact'
import { Expr } from '@doeixd/metakit'
const Read = Schema.Struct({ tags: Sets.of(Schema.String), note: Schema.Option(Schema.String) })
const answer = (wire, result) =>
  Expr.evaluate(Effect.runSync(decodeForSchema(wire, { schema: Read, result })), row)
export default [
  answer(${await wire(read.note)}, Schema.NullOr(Schema.String)),
  answer(${await wire(read.tags)}, Schema.Array(Schema.String)),
]`)
    expect(given).toEqual(['n', ['x', 'y']])
  })

  it('reads by a Schema given to it, before it has made any path', async () => {
    const given = await page(`${ROW}
import { givenTo, readBy } from '@doeixd/metakit/build'
export default givenTo(readBy(Row.ast, row), Option.some(Row.ast), undefined) === row`)
    expect(given).toBe(true)
  })

  it('gives one answer beside another copy, whichever read first', async () => {
    const code = await built(`${MOVES}\nexport default moves`)
    // cast: what the page gives as its default export
    const load = async () => (await opened(code)) as () => unknown
    const [one, other, late] = [await load(), await load(), await load()]
    expect([other(), one(), late(), other()]).toEqual(Array(4).fill([1, true]))
  })
})

describe('a page that only steps a loaded transition', () => {
  it('steps it with no reader of a Schema', async () => {
    const Counter = Schema.Struct({ count: Schema.Int, note: Schema.NullOr(Schema.String) })
    const add = Transition.make({
      state: Counter,
      input: Schema.Struct({ by: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(state.count, Num.add(state.count, input.by)),
        Transition.set(state.note, null),
      ],
    })
    const written = await Effect.runPromise(
      Artifact.encodeLoadable(add, { profile: Language.safeIntK3 }),
    )
    const program = `
import { Result } from 'effect'
import { step } from '@doeixd/metakit/transition'
import { coreOps } from '@doeixd/metakit/build'
import { load } from '@doeixd/metakit/interpreter'
const add = Result.getOrThrow(load(${JSON.stringify(written)}, Object.values(coreOps)))
export default Result.getOrThrow(step(add, { count: 1, note: 'n' }, { by: 2 })).state`
    expect(await page(program)).toEqual({ count: 3, note: null })
  })
})

const REFUSED =
  '[metakit] Node.Path makes a path with no Schema; make one that carries a Schema with `describedPath` from `@doeixd/metakit/build`'

describe('what reads a place by its Schema', () => {
  it('is brought by the maker of a path that carries one, and the plain maker refuses one, first or last', async () => {
    expect(
      await page(`
import { Option, Schema } from 'effect'
import * as Node from '@doeixd/metakit/node'
import { describedPath } from '@doeixd/metakit/build'
const says = make => { try { return Node.key(make()) } catch (error) { return error.message } }
const ast = Option.some(Schema.String.ast)
const plain = [
  () => Node.Path({ segments: ['a'], ast: Option.none() }),
  () => Node.Path({ segments: ['a'], ast }),
  () => Node.Path({ segments: ['a'], ast: Option.none(), root: { at: [], ast: ast.value } }),
]
const first = plain.map(says)
const made = says(() => describedPath({ segments: ['a'], ast }))
export default [first, plain.map(says), made]`),
    ).toEqual([
      ['$["a"]', REFUSED, REFUSED],
      ['$["a"]', REFUSED, REFUSED],
      expect.stringContaining('$["a"]'),
    ])
  })

  it('is handed over by one module, and no published entry gives the means to', () => {
    const src = `${packageDir}src/`
    const naming = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .map(file => file.replaceAll('\\', '/'))
      .filter(
        file =>
          file.endsWith('.ts') && readFileSync(src + file, 'utf8').includes('setPlaceReaders'),
      )
    expect(naming.sort()).toEqual(['keptSchemas.ts', 'placeReaders.ts'])
    const { exports }: { exports: Record<string, unknown> } = JSON.parse(
      readFileSync(`${packageDir}package.json`, 'utf8'),
    )
    expect(Object.keys(exports).filter(name => /\*|keptSchemas|placeReaders/.test(name))).toEqual(
      [],
    )
  })
})
