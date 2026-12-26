/**
 * What `torture-rows` and `torture-steps` cannot compare, because SQL declines
 * it: a bigint, a `Date`, a `DateTime` or a `BigDecimal` compared, chosen or
 * read as a value, a key of an open record, and the rows of a keyed list held
 * in one column. Evaluation answers each; every door must refuse it by name,
 * on both dialects, and never throw or answer. A door that comes to answer
 * one fails here: draw the shape in `support/tortureRows.ts` then, so that its
 * answers are compared. Whether such a place holds a value is compared there.
 */
import { BigDecimal, DateTime, Effect, Equal, Exit, Result, Schema } from 'effect'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Drizzle from '../src/index.js'
import { childOf, type Dialect } from './support/tortureRows.js'

/** A term whose type is not known here: the cases are of many Schemas. */
type Any = ReturnType<typeof Reflect.get>

const big = (text: string) => BigDecimal.fromStringUnsafe(text)
/** Pairs of values at the ends of each kind's range and precision, and past a number's. */
const kinds: Readonly<
  Record<
    string,
    { readonly schema: Schema.Top; readonly pairs: ReadonlyArray<readonly [unknown, unknown]> }
  >
> = {
  BigInt: {
    schema: Schema.BigInt,
    pairs: [
      [0n, 0n],
      [2n ** 53n, 2n ** 53n + 1n],
      [2n ** 63n - 1n, -(2n ** 63n)],
      [2n ** 200n, 2n ** 200n],
    ],
  },
  BigIntFromString: { schema: Schema.BigIntFromString, pairs: [[2n ** 53n, 2n ** 53n + 1n]] },
  Date: {
    schema: Schema.Date,
    pairs: [
      [new Date(0), new Date(0)],
      [new Date(8.64e15), new Date(-8.64e15)],
      [new Date(1), new Date(2)],
    ],
  },
  DateFromString: { schema: Schema.DateFromString, pairs: [[new Date(0), new Date(1)]] },
  DateTimeUtc: {
    schema: Schema.DateTimeUtc,
    pairs: [
      [DateTime.makeUnsafe(0), DateTime.makeUnsafe(0)],
      [DateTime.makeUnsafe(8.64e15), DateTime.makeUnsafe(-8.64e15)],
    ],
  },
  BigDecimal: {
    schema: Schema.BigDecimal,
    pairs: [
      [big('1.10'), big('1.1')],
      [big('0.1234567890123456789012345'), big('0.1234567890123456789012346')],
      [big('1e400'), big('-1e400')],
    ],
  },
}

const env = (row: Schema.Top, given: Schema.Top): Any => Path.forEnv({ row, given } as Any)
const drizzle = {
  postgres: (names: ReadonlyArray<string>) =>
    pgTable('t', Object.fromEntries(names.map(name => [name, pgText(name)]))),
  sqlite: (names: ReadonlyArray<string>) =>
    sqliteTable('t', Object.fromEntries(names.map(name => [name, sqliteText(name)]))),
}

/** What a door says: `refused` where it declines by name, and what it did otherwise. */
const said = async (ask: () => unknown): Promise<string> => {
  try {
    const answer: unknown = await ask()
    if (!Result.isResult(answer)) return `gave ${String(answer)}`
    if (Result.isSuccess(answer)) return `answered ${JSON.stringify(answer.success)}`
    const failure: Any = answer.failure
    return failure._tag === 'LowerUnsupportedError' ? 'refused' : `failed with ${String(failure)}`
  } catch (error) {
    return `threw ${String(error)}`
  }
}

const stored = (made: Any) =>
  Effect.runPromiseExit(
    Effect.result(made as Effect.Effect<unknown>).pipe(
      Effect.provide(Artifact.EvidenceStore.layerMemory),
    ),
  ).then(exit =>
    Exit.match(exit, {
      onFailure: cause => {
        throw new Error(String(cause))
      },
      onSuccess: answer => answer,
    }),
  )

/** Every door that reads a row, asked `term`; a `WHERE` is asked whether it holds a value of its own. */
const termDoors = (dialect: Dialect, names: ReadonlyArray<string>, term: Any, given: unknown) => {
  const options: Any = { dialect, env: { given } }
  const table: Any = drizzle[dialect](names)
  return {
    'Sql.toValue': () => Sql.toValue(term, options),
    'Sql.toWhere': () => Sql.toWhere(term, options),
    'Drizzle.toValue': () => Drizzle.toValue(term, table, options),
    'Drizzle.toWhere': () => Drizzle.toWhere(term, table, options),
    'stored toValue': () => stored(SqlStored.toValue(term, options)),
    'stored toWhere': () => stored(SqlStored.toWhere(term, options)),
  }
}

const stepDoors = (dialect: Dialect, names: ReadonlyArray<string>, step: Any, input: unknown) => {
  const table: Any = drizzle[dialect](names)
  return {
    'Sql.toUpdate': () => Sql.toUpdate('t', step, input as Any, { dialect }),
    'Drizzle.toUpdate': () => Drizzle.toUpdate(step, input as Any, table, { dialect }),
    'stored toUpdate': () => stored(SqlStored.toUpdate('t', step, input as Any, { dialect })),
  }
}

const refusedByAll = async (doors: Readonly<Record<string, () => unknown>>) => {
  const answers = await Promise.all(
    Object.entries(doors).map(async ([door, ask]) => [door, await said(ask)] as const),
  )
  expect(Object.fromEntries(answers)).toEqual(
    Object.fromEntries(Object.keys(doors).map(door => [door, 'refused'])),
  )
}

const dialects = ['postgres', 'sqlite'] as const

it.each(Object.keys(kinds).flatMap(kind => dialects.map(dialect => [kind, dialect] as const)))(
  '%s on %s: compared, chosen, read and written, each declined by name',
  async (kind, dialect) => {
    const { schema, pairs } = kinds[kind]!
    const Row = Schema.Struct({ a: schema, b: schema, none: Schema.NullOr(schema), n: Schema.Int })
    const { row, given } = env(Row, Schema.Struct({ v: schema }))
    for (const [a, b] of pairs) {
      const held = { row: { a, b, none: null, n: 1 }, given: { v: b } }
      const same = Equal.equals(a, b)
      const terms: ReadonlyArray<readonly [term: Any, answer: unknown]> = [
        [Eq.is(row.a, row.b), same],
        [Eq.isNot(row.a, row.b), !same],
        [Eq.equals(row.a, row.b), same],
        [Eq.is(row.a, given.v), same],
        [Eq.isNot(given.v, row.a), !same],
        [Eq.is(row.a, row.none), false],
        [Eq.equals(row.a, row.none), null],
        [Eq.is(Opt.getOrElse(row.none, row.a), row.b), same],
        [Eq.is(Expr.when(Ord.gt(row.n, 0), { then: row.a, else: row.b }), row.b), same],
      ]
      for (const [term, answer] of terms) {
        expect(Expr.evalResult(term, held as Any), Expr.show(term)).toEqual(Result.succeed(answer))
        await refusedByAll(termDoors(dialect, ['a', 'b', 'none', 'n'], term, held.given))
      }
      // Evaluation orders and computes on numbers alone, and refuses these as SQL does.
      for (const term of [Ord.lt(row.a, row.b), Num.add(row.a, row.b), Ord.gte(given.v, row.n)]) {
        expect(Result.isFailure(Expr.evalResult(term as Any, held as Any))).toBe(true)
        await refusedByAll(termDoors(dialect, ['a', 'b', 'none', 'n'], term, held.given))
      }
      const step: Any = Transition.make({
        state: Row,
        input: Schema.Struct({ v: schema }),
        apply: ({ input, state }: Any) => [Transition.set(state.a, input.v)],
      } as Any)
      expect(Result.isSuccess(Transition.step(step, held.row as Any, { v: b } as Any))).toBe(true)
      await refusedByAll(stepDoors(dialect, ['a', 'b', 'none', 'n'], step, { v: b }))
    }
  },
)

it.each(dialects)(
  'a key of an open record on %s, held, absent or named as Object names one',
  async dialect => {
    const Row = Schema.Struct({ r: Schema.Record(Schema.String, Schema.Int), n: Schema.Int })
    const { row } = env(Row, Schema.Struct({}))
    for (const [key, answer] of [
      ['held', true],
      ['absent', null],
      ['constructor', null],
      ['hasOwnProperty', null],
      ['__proto__', null],
    ] as const) {
      const term = Ord.gt(childOf(row.r, key), 0)
      const held = { row: { r: { held: 7 }, n: 1 }, given: {} }
      expect(Expr.evalResult(term as Any, held as Any), key).toEqual(Result.succeed(answer))
      await refusedByAll(termDoors(dialect, ['r', 'n', `r_${key}`], term, {}))
      const step: Any = Transition.make({
        state: Row,
        input: Schema.Struct({}),
        apply: ({ state }: Any) => [Transition.set(childOf(state.r, key), 1)],
      } as Any)
      await refusedByAll(stepDoors(dialect, ['r', 'n', `r_${key}`], step, {}))
    }
  },
)

it.each(dialects)('the rows of a keyed list in one column on %s', async dialect => {
  const Item = Schema.Struct({ id: Text.wellFormed, slot: Schema.Int, n: Schema.Int })
  for (const [rows, key] of [
    [Arr.keyed(Item, each => each.id), 'x'],
    [
      Arr.keyed(
        Item,
        Key.by(each => [each.id, each.slot]),
      ),
      ['x', 1],
    ],
  ] as ReadonlyArray<readonly [Any, unknown]>) {
    const Row = Schema.Struct({ list: rows, n: Schema.Int })
    const { row } = env(Row, Schema.Struct({}))
    const held = {
      row: Schema.decodeUnknownSync(Row as Any)({ list: [{ id: 'x', slot: 1, n: 7 }], n: 1 }),
      given: {},
    }
    const found = Arr.byKey(row.list, key as Any)
    for (const [term, answer] of [
      [Ord.gt(Reflect.apply(Rec.get, undefined, [found, (each: Any) => each.n]), 0), true],
      [Opt.isSome(found), true],
      [Arr.any(row.list, (each: Any) => Ord.gt(each.n, 9)), false],
      [Arr.every(row.list, (each: Any) => Ord.gt(each.n, 0)), true],
      [Eq.is(row.list, row.list), true],
    ] as ReadonlyArray<readonly [Any, unknown]>) {
      expect(Expr.evalResult(term, held as Any), Expr.show(term)).toEqual(Result.succeed(answer))
      await refusedByAll(termDoors(dialect, ['list', 'n'], term, {}))
    }
    const item = { id: 'y', slot: 2, n: 1 }
    for (const write of [
      (state: Any) => Transition.patch(state.list, key as Any, () => ({ n: 8 })),
      (state: Any) => Transition.append(state.list, item as Any),
    ]) {
      const step: Any = Transition.make({
        state: Row,
        input: Schema.Struct({}),
        apply: ({ state }: Any) => [write(state)],
      } as Any)
      expect(Result.isSuccess(Transition.step(step, held.row as Any, {} as Any))).toBe(true)
      await refusedByAll(stepDoors(dialect, ['list', 'n'], step, {}))
    }
  }
})
