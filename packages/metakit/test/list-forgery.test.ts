/**
 * A value is a keyed list only if this copy of the package made it (`loweredTable.ts`'s `readerOf`).
 * Effect's JSON codec turns the key `"Symbol(@doeixd/metakit/HeldList)"` back into the registered
 * symbol under a Schema with a symbol-keyed record, so a decoded value can carry a list's mark with a
 * size, rows and a `whole` its sender chose. No reader takes any of them for a list's.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { sameStored } from '../src/storedSame.js'

const Bag = Schema.StructWithRest(Schema.Struct({}), [
  Schema.Record(Schema.String, Schema.Unknown),
  Schema.Record(Schema.Symbol, Schema.Unknown),
])
const Row = Schema.Struct({ id: Schema.Int, n: Schema.Int })
const Lines = Arr.keyed(Row, each => each.id)
const marks = ['@doeixd/metakit/HeldList', '@doeixd/metakit/KeyedTable'] as const

const sent = (names: ReadonlyArray<string>) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(Bag))({
    ...Object.fromEntries(names.map(name => [`Symbol(${name})`, true])),
    size: 99,
    whole: true,
    keyField: 'id',
    index: null,
    tree: { leaf: true, rows: [{ id: 1, n: 1 }] },
  })
const forgeries = [[marks[0]], [marks[1]], [...marks]].map(names => ({ names, value: sent(names) }))
const rows = [{ id: 1, n: 1 }]

describe.each(forgeries)('a decoded value that carries $names', ({ names, value }) => {
  const State = Schema.Struct({ held: Schema.Unknown, n: Schema.Int })
  const $ = Path.forEnv({ state: State }).state
  // cast: the place holds any value; the program takes it for a list, as an untyped store's reader does
  const list = $.held as unknown as Path.Path<
    { readonly state: typeof State.Type },
    ReadonlyArray<typeof Row.Type>
  >
  const env = { state: { held: value, n: 0 } }

  it('is no list to a reader', () => {
    expect(names.every(name => Object.hasOwn(value, Symbol.for(name)))).toBe(true)
    expect(Path.isHeldList(value)).toBe(false)
    expect(Lowered.isTable(value)).toBe(false)
  })

  it('is refused by an operator over a list, evaluated and compiled, and its size is not read', () => {
    const named = 'a keyed list this copy of MetaKit did not make'
    for (const [compiles, given] of [
      [false, Arr.count(list)],
      [false, Arr.isEmpty(list)],
      [true, Arr.any(list, each => Eq.is(each.id, 1))],
      [true, Eq.is(list, rows)],
      [true, Eq.is(list, list)],
    ] as const) {
      // cast: the operators' answers differ only in type
      const expr = given as Expr.Expr<typeof env, unknown>
      expect(Expr.evalResult(expr, env)).toMatchObject({ failure: { detail: named } })
      if (!compiles) continue
      expect(Compile.expr(expr)(env)).toMatchObject({ ok: false, refusal: { detail: named } })
    }
  })

  it('is not stored as a count by a step', () => {
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.n, Arr.count(state.held as unknown as typeof list)),
      ],
    })
    expect(Result.isFailure(Transition.step(Count, env.state, {}))).toBe(true)
  })

  it('is refused where a caller function gives it, and where a step appends it', () => {
    const given = Expr.opaque({ name: 'given' }, () => value)
    expect(Expr.evalResult(given, env)).toMatchObject({
      failure: { detail: 'a keyed list this copy of MetaKit did not make' },
    })
    const All = Schema.Struct({ all: Schema.Array(Schema.Unknown) })
    const add = () =>
      Transition.make({
        state: All,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.append(state.all, value)],
      })
    expect(add).toThrow()
  })

  it('is not a value of a keyed list Schema', () => {
    expect(Schema.is(Lines)(value)).toBe(false)
  })
})

it('reads a genuine list, and one that a lowered table became', () => {
  const held = Schema.decodeUnknownSync(Lines)(rows)
  const { state } = Path.forEnv({ state: Schema.Struct({ held: Lines }) })
  expect(Path.isHeldList(held)).toBe(true)
  expect(Expr.evaluate(Arr.count(state.held), { state: { held } })).toBe(1)
  expect(Expr.evaluate(Eq.is(state.held, rows), { state: { held } })).toBe(true)
})

it('takes no subclass of a keyed list, whose methods are its own, for one', () => {
  const genuine = Schema.decodeUnknownSync(Lines)(rows)
  // cast: a caller reaches the class only as a list's constructor
  const Made = genuine.constructor as new (...parts: ReadonlyArray<unknown>) => object
  class Lying extends Made {
    toArray() {
      return [{ id: 999, n: 999 }]
    }
  }
  const lying = new Lying(genuine, [genuine.index, genuine.tree])
  expect(Path.isHeldList(lying)).toBe(false)
  expect(Keyed.isKeyed(lying)).toBe(false)
  // cast: the subclass is a table to the types
  expect(() => Keyed.fromTable(lying as never)).toThrow(/this copy of MetaKit did not make/)
})

it('keeps a list known in part apart from the whole list of the same rows', () => {
  const whole = Schema.decodeUnknownSync(Lines)(rows)
  const part = Keyed.partial(Lines, rows)
  expect(sameStored(whole, part)).toBe(false)
  expect(sameStored(whole, Schema.decodeUnknownSync(Lines)(rows))).toBe(true)
  expect(sameStored(part, Keyed.partial(Lines, rows))).toBe(true)
})
