/**
 * A value is a keyed list only if this copy of the package made it (`loweredTable.ts`'s `readerOf`).
 * Effect's JSON codec turns the key `"Symbol(@doeixd/metakit/HeldList)"` back into the registered
 * symbol under a Schema with a symbol-keyed record, so a decoded value can carry a list's mark with a
 * size, rows and a `whole` its sender chose. No reader takes any of them for a list's.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { KeyedTable } from '../src/keyedTable.js'
import { keyedOfParts } from '../src/keyedList.js'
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
  const named = 'a keyed list this copy of MetaKit did not make'

  it('is no list to a reader', () => {
    expect(names.every(name => Object.hasOwn(value, Symbol.for(name)))).toBe(true)
    expect(Path.isHeldList(value)).toBe(false)
    expect(Lowered.isTable(value)).toBe(false)
  })

  it('is refused by an operator over a list, evaluated and compiled, and its size is not read', () => {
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

  it('is refused by name even when a caller hands it directly to the operator', () => {
    // Reading a path would refuse the mark before the operator sees it.
    for (const [op, lower] of [
      [Eq.inOp, Lowered.isIn],
      [Eq.isOp, Lowered.is],
    ] as const) {
      const refusal = { reason: 'unsupported', at: op.id, detail: named }
      expect(Node.apply(op, [1, value])).toMatchObject(refusal)
      expect(Result.try(() => lower(1, value))).toMatchObject({ failure: refusal })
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
      failure: { detail: named },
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

it('does not let the list constructor turn partial rows into a complete list', () => {
  const part = Keyed.partial(Lines, rows)
  const source = { keyField: 'id', whole: true }
  expect(() => Reflect.construct(part.constructor, [source, [part.index, part.tree]])).toThrow(
    TypeError,
  )
})

it('does not let the table constructor relabel a partial list by a different field', () => {
  const part = Keyed.partial(Lines, rows)
  const Table = Object.getPrototypeOf(part.constructor)
  const relabeled = Reflect.construct(Table, ['n', part.index, part.tree])
  if (!(relabeled instanceof KeyedTable)) throw new Error('expected a raw table')
  expect(Lowered.isTable(relabeled)).toBe(false)
  expect(() => Keyed.fromTable<typeof Row.Type, 'n'>(relabeled)).toThrow(
    /this copy of MetaKit did not make/,
  )
})

it('does not let a borrowed list method vouch for a different receiver', () => {
  const held = Keyed.make(Lines, [...rows, { id: 2, n: 2 }])
  const receiver = {
    keyField: 'n',
    whole: true,
    index: held.index,
    tree: held.tree,
    size: held.size,
  }
  expect(() => Reflect.apply(held.rebuild, receiver, [rows])).toThrow(TypeError)
  // A missing key returns the receiver before a private method can reject it.
  for (const key of [1, 3]) {
    expect(() => Reflect.apply(held.move, receiver, [key, 1])).toThrow(TypeError)
  }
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
  expect(() => new Lying(genuine, [genuine.index, genuine.tree])).toThrow(TypeError)
  const lying: unknown = Object.create(Lying.prototype)
  if (!(lying instanceof KeyedTable)) throw new Error('expected the table prototype')
  expect(Path.isHeldList(lying)).toBe(false)
  expect(Keyed.isKeyed(lying)).toBe(false)
  expect(() => Keyed.fromTable<typeof Row.Type, 'id'>(lying)).toThrow(
    /this copy of MetaKit did not make/,
  )
})

it('refuses even a list made here if its index and tree do not belong together', () => {
  const genuine = Keyed.make(Lines, rows)
  const other = Keyed.make(Lines, [{ id: 2, n: 1 }])
  const mixed = keyedOfParts(genuine, [other.index, genuine.tree])
  expect(Keyed.isKeyed(mixed)).toBe(false)
})

it('keeps a list known in part apart from the whole list of the same rows', () => {
  const whole = Schema.decodeUnknownSync(Lines)(rows)
  const part = Keyed.partial(Lines, rows)
  expect(sameStored(whole, part)).toBe(false)
  expect(sameStored(whole, Schema.decodeUnknownSync(Lines)(rows))).toBe(true)
  expect(sameStored(part, Keyed.partial(Lines, rows))).toBe(true)
})
