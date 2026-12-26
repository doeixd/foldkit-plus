/**
 * Every combination of `For` over a tuple, read through each way a path may
 * reach it (`support/ways.ts`): null in every state where the read of the
 * tuple is null, whichever place above it holds no value, and the answer over
 * the plain tuple in every other. Every reader is asked, SQLite of a stored row.
 */
import { DatabaseSync } from 'node:sqlite'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, For, Opt, Path, Transition } from '../src/index.js'
import * as Operation from '../src/operation.js'
import * as Prove from '../src/prove.js'
import * as Sql from '../src/sql.js'
import * as Verdict from '../src/verdict.js'
import * as Fn from '../src/fn.js'
import * as Num from '../src/ops/num.js'
import { compiledOutcome, referenceOutcome } from './support/holdLaw.js'
import { cellsOf, keyed } from './support/ways.js'

// Bounded, so that no sum of a row's is past what an integer holds, which refuses.
const Digit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))
const Pair = Schema.Tuple([Digit, Digit])
type Pair = typeof Pair.Type
/** A path has no Schema for a field one variant lacks, so `For` counts none there. */
const cells = cellsOf({ 'a tuple': [Pair, [[1, 2]]] }).filter(
  ({ chain }) => !chain.includes('a union one variant of which lacks it'),
)
const plus = Operation.derived({
  id: 'forWay.plus',
  definition: Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a, b }) => Num.add(a, b)).returns(
    Schema.Int,
  ),
  args: p => [p.a, p.b],
  claims: { associative: true, identity: { value: 0, side: 'both' } },
})
const foreign = Operation.implementations('for-way', plus.implementation)

type Make = (of: Path.Path<unknown, Pair>) => Path.Expr<unknown, unknown>
/** Each combination over a tuple, and its answer over `[1, 2]`. A combination `For` offers and this lacks fails below. */
const makers: Readonly<Record<string, readonly [make: Make, over: unknown]>> = {
  every: [of => For.every(of, ({ each }) => Eq.is(each, 1)), false],
  any: [of => For.any(of, ({ each }) => Eq.is(each, 1)), true],
  count: [of => For.count(of, ({ each }) => Eq.is(each, 1)), 1],
  sum: [of => For.sum(of, ({ each }) => each), 3],
  first: [of => For.first(of, ({ each }) => each), 1],
  tuple: [of => For.tuple(of, ({ each }) => each), [1, 2]],
  fold: [of => For.fold(of, plus, ({ each }) => each), 3],
}
/** What else the module offers: sources, and readers of a term's origin. */
const others = ['fields', 'originOf', 'range', 'table']

const tupleIn = (row: object, keys: ReadonlyArray<string>) =>
  // cast: the field at each key of the cell, read as an accessor reads it.
  ['x', ...keys].reduce<object>((path, key) => Reflect.get(path, key) as object, row) as Path.Path<
    unknown,
    Pair
  >

describe('For over a tuple that may be missing', () => {
  it('asks every combination', () => {
    const offered = Object.entries(For).flatMap(([name, value]) =>
      typeof value === 'function' && !others.includes(name) ? [name] : [],
    )
    expect(offered.sort()).toEqual(Object.keys(makers).sort())
  })

  it.each(
    cells.flatMap(cell =>
      Object.entries(makers).map(([name, maker]) => ({
        name: `For.${name} over ${cell.name}`,
        cell,
        maker,
      })),
    ),
  )('$name', async ({ cell, maker: [make, over] }) => {
    const Row = Schema.Struct({ x: cell.schema })
    const term = make(tupleIn(Path.from(Row), cell.keys))
    const read = tupleIn(Path.from(Row), cell.keys)
    const step = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Was', { it: make(tupleIn(state, cell.keys)) })],
    })
    let everNull = false
    for (const value of cell.values) {
      // cast: a field left out is one the row's Schema admits.
      const row = keyed('x', value) as unknown as typeof Row.Type
      const missing = Expr.evaluate(read, row) === null
      everNull ||= missing
      const want = { kind: 'value', value: missing ? null : over }
      expect(referenceOutcome(term, row, { foreign }), JSON.stringify(row)).toEqual(want)
      expect(referenceOutcome(Expr.residualize(term, {}), row, { foreign })).toEqual(want)
      const stepped = Transition.step(step, row, {}, undefined, { foreign })
      expect(Result.getOrThrow(stepped).emitted).toEqual([{ _tag: 'Was', it: want.value }])
    }
    const verdict = await Effect.runPromise(Prove.invariant(Row, Opt.isSome(term)))
    expect(everNull ? Verdict.isTrue(verdict) : Verdict.isFalse(verdict)).toBe(false)
  })

  it('SQLite and the compiled reader answer so of a stored row', () => {
    const Own = Schema.Struct({ a_t: Schema.NullOr(Pair) })
    const Above = Schema.Struct({ a: Schema.NullOr(Schema.Struct({ t: Pair })) })
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE "r" ("a_t" TEXT)')
    db.exec('INSERT INTO "r" VALUES (NULL), (\'[1,2]\')')
    for (const [name, [make, over]] of Object.entries(makers)) {
      if (name === 'fold') continue
      const own = make(tupleIn({ x: Path.from(Own).a_t }, []))
      const above = make(tupleIn({ x: Path.from(Above).a }, ['t']))
      expect(compiledOutcome(own, { a_t: null }), name).toEqual({ kind: 'value', value: null })
      expect(compiledOutcome(above, { a: null }), name).toEqual({ kind: 'value', value: null })
      // A column holds no list, so SQL has no value for a tuple.
      if (name === 'tuple') continue
      for (const term of [own, above]) {
        const { text, params } = Result.getOrThrow(
          Sql.toValue(term, { dialect: 'sqlite', rowPrefix: Path.root() }),
        )
        const rows = db.prepare(`SELECT (${text}) AS "v" FROM "r" ORDER BY "a_t" IS NOT NULL`)
        const held = typeof over === 'boolean' ? Number(over) : over
        // cast: the parameters are the numbers of the bodies.
        expect(
          rows.all(...(params as Array<number>)).map(({ v }) => v),
          name,
        ).toEqual([null, held])
      }
    }
    db.close()
  })

  it('For.fields refuses a struct beneath a place that may hold none', () => {
    const Above = Schema.Struct({
      a: Schema.NullOr(Schema.Struct({ s: Schema.Struct({ n: Schema.Int }) })),
    })
    // @ts-expect-error the read may be null
    expect(() => For.fields(Path.from(Above).a.s)).toThrow(/place above "a\.s" may hold no value/)
  })
})
